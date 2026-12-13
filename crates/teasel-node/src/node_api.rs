use std::ffi::{c_char, c_void};

/// `napi_env`: handle to the JS engine instance running the call; every `napi_*` call takes it
pub(crate) type Env = *mut c_void;
/// `napi_value`: handle to a value on the JS heap
pub(crate) type Value = *mut c_void;
/// `napi_callback_info`: handle to the call's arguments, read with `napi_get_cb_info`
pub(crate) type CallbackInfo = *mut c_void;
/// `napi_ref`: handle that keeps a JS value from being garbage collected
pub(crate) type Ref = *mut c_void;

pub(crate) type Result<T> = std::result::Result<T, String>;

// a Windows DLL cannot leave an import unresolved, so there `load` looks each function up in node.exe or libnode.dll
macro_rules! api {
	($(fn $name:ident($($arg:ident: $ty:ty),*) $(-> $out:ty)?;)*) => {
		#[cfg(windows)]
		#[expect(non_upper_case_globals)]
		mod symbols {
			use std::sync::atomic::AtomicUsize;
			$(pub(crate) static $name: AtomicUsize = AtomicUsize::new(0);)*
		}

		$(
			#[allow(unused_mut, unused_parens)]
			pub(crate) unsafe fn $name($($arg: $ty),*) -> Result<($($out)?)> {
				#[cfg(not(windows))]
				unsafe extern "C" {
					fn $name($($arg: $ty,)* $(out: *mut $out)?) -> i32;
				}
				#[cfg(windows)]
				let $name: unsafe extern "C" fn($($ty,)* $(*mut $out)?) -> i32 =
					unsafe { std::mem::transmute(symbols::$name.load(std::sync::atomic::Ordering::Relaxed)) };
				let mut out = ($(unsafe { std::mem::zeroed::<$out>() })?);
				match unsafe { $name($($arg,)* $(&mut out as *mut $out)?) } {
					0 => Ok(out),
					status => Err(format!("{}: Node-API status {status}", stringify!($name))),
				}
			}
		)*

		#[cfg(windows)]
		pub(crate) unsafe fn load() -> bool {
			let exe = unsafe { GetModuleHandleW(std::ptr::null()) };
			let host = if unsafe { GetProcAddress(exe, c"napi_create_function".as_ptr()) }.is_null() {
				let name: Vec<u16> = "libnode.dll\0".encode_utf16().collect();
				unsafe { GetModuleHandleW(name.as_ptr()) }
			} else {
				exe
			};
			let mut found = !host.is_null();
			$(
				let at = if host.is_null() {
					std::ptr::null_mut()
				} else {
					unsafe { GetProcAddress(host, concat!(stringify!($name), "\0").as_ptr().cast()) }
				};
				found &= !at.is_null();
				symbols::$name.store(at as usize, std::sync::atomic::Ordering::Relaxed);
			)*
			found
		}
	};
}

#[cfg(windows)]
#[link(name = "kernel32")]
unsafe extern "system" {
	fn GetModuleHandleW(name: *const u16) -> *mut c_void;
	fn GetProcAddress(module: *mut c_void, name: *const c_char) -> *mut c_void;
}

api! {
	fn napi_create_function(env: Env, name: *const c_char, length: usize, cb: Option<unsafe extern "C" fn(Env, CallbackInfo) -> Value>, data: *mut c_void) -> Value;
	fn napi_set_named_property(env: Env, object: Value, name: *const c_char, value: Value);
	fn napi_get_cb_info(env: Env, info: CallbackInfo, argc: *mut usize, argv: *mut Value, this: *mut Value, data: *mut *mut c_void);
	fn napi_get_typedarray_info(env: Env, array: Value, kind: *mut i32, length: *mut usize, data: *mut *mut c_void, buffer: *mut Value, offset: *mut usize);
	fn napi_get_value_double(env: Env, value: Value) -> f64;
	fn napi_create_buffer(env: Env, bytes: usize, data: *mut *mut c_void) -> Value;
	fn napi_add_env_cleanup_hook(env: Env, hook: unsafe extern "C" fn(*mut c_void), data: *mut c_void);
	fn napi_create_typedarray(env: Env, kind: i32, length: usize, buffer: Value, offset: usize) -> Value;
	fn napi_create_reference(env: Env, value: Value, count: u32) -> Ref;
	fn napi_delete_reference(env: Env, reference: Ref);
	fn napi_get_reference_value(env: Env, reference: Ref) -> Value;
	fn napi_create_string_utf8(env: Env, text: *const c_char, length: usize) -> Value;
	fn napi_create_array_with_length(env: Env, length: usize) -> Value;
	fn napi_set_element(env: Env, array: Value, index: u32, value: Value);
	fn napi_throw_error(env: Env, code: *const c_char, message: *const c_char);
}
