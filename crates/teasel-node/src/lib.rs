//! The Node addon: the same operations as the WebAssembly module, the source read where V8
//! keeps its bytes.

mod node_api;

use std::cell::Cell;
use std::ffi::{CString, c_void};
use std::ptr::null_mut;

use node_api::*;
use teasel::Options;
use teasel::engine;
use teasel::handed::{Allocation, Element, Raw};

// RUSTFLAGS in the environment replaces .cargo/config.toml's flags, and nothing loads the addon on a Windows without the redistributable
#[cfg(all(target_env = "msvc", not(target_feature = "crt-static")))]
compile_error!("the addon links the C runtime statically: build with .cargo/config.toml's rustflags");

thread_local! {
	/// The environment the session's buffers live in, and the array of the tree's views JavaScript holds.
	static VIEW: Cell<(Env, Ref)> = const { Cell::new((null_mut(), null_mut())) };
}

fn args<const N: usize>(env: Env, info: CallbackInfo) -> Result<[Value; N]> {
	let mut argv = [null_mut(); N];
	let mut argc = N;
	unsafe { napi_get_cb_info(env, info, &mut argc, argv.as_mut_ptr(), null_mut(), null_mut()) }?;
	if argc < N {
		return Err(format!("{N} arguments expected"));
	}
	Ok(argv)
}

fn source_text<'a>(env: Env, value: Value) -> Result<&'a str> {
	let (mut kind, mut length, mut data) = (0, 0, null_mut());
	unsafe { napi_get_typedarray_info(env, value, &mut kind, &mut length, &mut data, null_mut(), null_mut()) }?;
	if kind != kind_of(Element::U8) {
		return Err("a Uint8Array expected".into());
	}
	if length == 0 || data.is_null() {
		return Ok("");
	}
	std::str::from_utf8(unsafe { std::slice::from_raw_parts(data.cast::<u8>(), length) })
		.map_err(|_| "the source is not UTF-8".into())
}

unsafe extern "C" fn parse(env: Env, info: CallbackInfo) -> Value {
	guard(env, || {
		let [source, flags, language] = args::<3>(env, info)?;
		let source = source_text(env, source)?;
		let options = Options(unsafe { napi_get_value_double(env, flags) }? as u32);
		let entry = engine::entry(unsafe { napi_get_value_double(env, language) }?)?;
		engine::parse(source, options, entry);
		view(env)
	})
}

// the views of the last parse's tree, in the layout's order, `undefined` for a table no parse has
// filled; undefined before any. The array is kept: a call sets the views whose buffers moved since
// the last, and the answer's words say when one has
unsafe extern "C" fn tree(env: Env, _: CallbackInfo) -> Value {
	guard(env, || {
		let mut moved = Vec::new();
		let mut count = 0;
		let found = teasel::engine::tree(&mut |buffer| {
			if let Some(buffer) = buffer {
				moved.push((count, buffer_view(env, buffer)));
			}
			count += 1;
		});
		if !found {
			return Ok(null_mut());
		}
		let (_, kept) = VIEW.get();
		let array = if kept.is_null() {
			let array = unsafe { napi_create_array_with_length(env, count as usize) }?;
			VIEW.set((env, unsafe { napi_create_reference(env, array, 1) }?));
			array
		} else {
			unsafe { napi_get_reference_value(env, kept) }?
		};
		for (i, value) in moved {
			if let Some(value) = value? {
				unsafe { napi_set_element(env, array, i, value) }?;
			}
		}
		Ok(array)
	})
}

/// `napi_typedarray_type`
fn kind_of(element: Element) -> i32 {
	match element {
		Element::U8 => 1,
		Element::U32 => 6,
		Element::F64 => 8,
	}
}

unsafe extern "C" fn layout(env: Env, _: CallbackInfo) -> Value {
	guard(env, || {
		let text = teasel::engine::layout_json();
		unsafe { napi_create_string_utf8(env, text.as_ptr().cast(), text.len()) }
	})
}

// a panic must not cross into the host; it and any error become a thrown Error
fn guard(env: Env, f: impl FnOnce() -> Result<Value> + std::panic::UnwindSafe) -> Value {
	let result = match std::panic::catch_unwind(|| {
		fresh(env);
		unsafe { teasel::handed::allocating(allocate, release, f) }
	}) {
		Ok(result) => result,
		Err(panic) => {
			let message = panic
				.downcast_ref::<&str>()
				.map(|s| s.to_string())
				.or_else(|| panic.downcast_ref::<String>().cloned())
				.unwrap_or_else(|| "panic".into());
			// a payload's drop can panic again, and a second panic aborts
			std::mem::forget(panic);
			teasel::engine::reset_session();
			Err(message)
		}
	};
	match result {
		Ok(value) => value,
		Err(message) => {
			let message = CString::new(message.replace('\0', " ")).unwrap();
			let _ = unsafe { napi_throw_error(env, std::ptr::null(), message.as_ptr()) };
			null_mut()
		}
	}
}

fn allocate(layout: std::alloc::Layout) -> Allocation {
	let (env, _) = VIEW.get();
	assert!(!env.is_null(), "buffer allocation needs a live environment");
	let result = (|| {
		let mut data = null_mut();
		let buffer = unsafe { napi_create_buffer(env, layout.size(), &mut data) }?;
		let ptr = std::ptr::NonNull::new(data.cast::<u8>()).ok_or("null buffer allocation")?;
		let (mut array, mut offset) = (null_mut(), 0);
		unsafe { napi_get_typedarray_info(env, buffer, null_mut(), null_mut(), null_mut(), &mut array, &mut offset) }?;
		assert_eq!(offset, 0, "a buffer must cover its backing store");
		let reference = unsafe { napi_create_reference(env, array, 1) }?;
		Ok(Allocation {
			ptr,
			token: std::ptr::NonNull::new(reference).ok_or("null buffer reference")?,
		})
	})();
	result.unwrap_or_else(|error: String| {
		eprintln!("{error}");
		std::alloc::handle_alloc_error(layout)
	})
}

// a session never mixes environments (`fresh` resets it first), so the token's is the current one
fn release(reference: std::ptr::NonNull<c_void>) {
	let _ = unsafe { napi_delete_reference(VIEW.get().0, reference.as_ptr()) };
}

fn buffer_view(env: Env, buffer: &mut dyn Raw) -> Result<Option<Value>> {
	let Some(reference) = buffer.allocation() else {
		return Ok(None);
	};
	let array = unsafe { napi_get_reference_value(env, reference.as_ptr()) }?;
	let element = buffer.element();
	let length = buffer.capacity_bytes() / element.size();
	let view = unsafe { napi_create_typedarray(env, kind_of(element), length, array, 0) }?;
	Ok(Some(view))
}

// the answer is written into the words in place; one the words outgrew stays with the view that shows it.
// Null, `undefined` to JavaScript, while the view it holds still shows them
fn view(env: Env) -> Result<Value> {
	teasel::engine::words(|words| {
		let value = buffer_view(env, words)?.unwrap_or(null_mut());
		// past 256 KB, a buffer four times too big is left to its view
		if words.capacity() > 1 << 16 && words.capacity() > 4 * words.len() {
			words.renew(2 * words.len());
		}
		Ok(value)
	})
}

fn fresh(env: Env) {
	let (view_env, kept) = VIEW.get();
	if view_env != env {
		teasel::engine::reset_session();
		if !kept.is_null() {
			let _ = unsafe { napi_delete_reference(view_env, kept) };
		}
		VIEW.set((env, null_mut()));
	}
}

unsafe extern "C" fn cleanup(data: *mut c_void) {
	if VIEW.get().0 == data.cast() {
		fresh(null_mut());
	}
}

/// # Safety
/// Called by Node once per load with a live `env` and the module's `exports` object.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn napi_register_module_v1(env: Env, exports: Value) -> Value {
	// without Node-API there is nothing to throw with: Node reports the module as not registered
	#[cfg(windows)]
	if !unsafe { node_api::load() } {
		eprintln!("teasel: this process does not provide Node-API");
		return null_mut();
	}
	guard(env, || {
		unsafe { napi_add_env_cleanup_hook(env, cleanup, env.cast()) }?;
		for (name, callback) in [
			(c"parse", parse as unsafe extern "C" fn(Env, CallbackInfo) -> Value),
			(c"tree", tree),
			(c"layout", layout),
		] {
			let function =
				unsafe { napi_create_function(env, name.as_ptr(), name.count_bytes(), Some(callback), null_mut()) }?;
			unsafe { napi_set_named_property(env, exports, name.as_ptr(), function) }?;
		}
		Ok(exports)
	})
}
