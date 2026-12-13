use std::borrow::Cow;
use std::cell::{Cell, RefCell};

/// Three words a buffer: the tree's, then the words'.
const VIEWS_WORDS: usize = 3 * (teasel::ast::VIEWS.len() + 1);

thread_local! {
	static TEXT: RefCell<Cow<'static, str>> = const { RefCell::new(Cow::Borrowed("")) };
	/// Each of the answer's buffers by its address, room in bytes and element size, zero for a table no parse filled: the tree's, then the words'.
	static VIEWS: Cell<[u32; VIEWS_WORDS]> = const { Cell::new([0; VIEWS_WORDS]) };
	/// Where the last answer's buffers sat.
	static SAT: Cell<u64> = const { Cell::new(0) };
}

#[unsafe(no_mangle)]
pub extern "C" fn alloc(len: u32) -> *mut u8 {
	if len == 0 {
		return std::ptr::NonNull::dangling().as_ptr();
	}
	let layout = std::alloc::Layout::array::<u8>(len as usize).unwrap();
	let ptr = unsafe { std::alloc::alloc(layout) };
	if ptr.is_null() {
		std::alloc::handle_alloc_error(layout);
	}
	ptr
}

/// # Safety
/// `ptr` is `capacity` bytes from `alloc`, `len` of them the source, taken over here. `word` is
/// the options as a number. 0: the answer's buffers sit where the last one's did; 2: `views` says
/// where they sit now; 1: what is wrong with the call at `text_ptr`, for JavaScript to throw.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn parse(ptr: *mut u8, len: u32, capacity: u32, word: f64) -> u32 {
	let source = unsafe { Vec::from_raw_parts(ptr, len as usize, capacity as usize) };
	let source = std::str::from_utf8(&source).map_err(|_| "the source is not UTF-8".to_string());
	let parsed = source.and_then(|source| {
		Ok(teasel::engine::parse(source, teasel::engine::options(word)?))
	});
	match parsed {
		Ok(sits) => 2 * u32::from(SAT.replace(sits) != sits),
		Err(message) => {
			TEXT.set(Cow::Owned(message));
			1
		}
	}
}

#[unsafe(no_mangle)]
pub extern "C" fn text_ptr() -> *const u8 {
	TEXT.with(|t| t.borrow().as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn text_len() -> u32 {
	TEXT.with(|t| t.borrow().len() as u32)
}

#[unsafe(no_mangle)]
pub extern "C" fn views() -> *const u32 {
	let mut out = [0u32; VIEWS_WORDS];
	let mut at = 0;
	teasel::engine::views(&mut |buffer| {
		if let Some(buffer) = buffer {
			out[at..][..3].copy_from_slice(&[
				buffer.as_ptr() as u32,
				buffer.capacity_bytes() as u32,
				buffer.element().size() as u32,
			]);
		}
		at += 3;
	});
	VIEWS.set(out);
	VIEWS.with(|t| t.as_ptr() as *const u32)
}

#[unsafe(no_mangle)]
pub extern "C" fn layout() {
	TEXT.set(Cow::Borrowed(teasel::engine::layout_json()));
}
