//! The command line: one file, or a batch of jobs, answered as JSON.
//!
//! `teasel [--typescript] [--erase] [--recover] [--stylesheet|--svelte] FILE` prints the
//! answer as JSON: the node as `node`, then the comments, what erasure kept and the scopes; a
//! parse that fails has `node` null and its `error`, as the package answers it. The file is
//! JavaScript, or a stylesheet or a Svelte component. `--erase` erases TypeScript: a module with
//! `--typescript`, a component whose script tag says so.
//!
//! `teasel --batch` reads jobs from stdin, each a header line `FLAGS LENGTH` followed by LENGTH
//! bytes of source, and prints one JSON line per job. FLAGS is the option word as the bridges
//! take it.
//! The JSON output reports UTF-16 offsets, as JavaScript counts them.

use std::io::{self, BufRead, Read, Write};
use std::process::ExitCode;
use teasel::{Options, engine, estree};

fn batch() -> io::Result<()> {
	let stdin = io::stdin();
	let mut input = stdin.lock();
	let stdout = io::stdout();
	let mut out = io::BufWriter::new(stdout.lock());
	let mut header = String::new();
	loop {
		header.clear();
		if input.read_line(&mut header)? == 0 {
			return Ok(());
		}
		let mut words = header.split_ascii_whitespace();
		let mut word = || words.next().and_then(|w| w.parse::<u32>().ok());
		let (Some(flags), Some(length), None) = (word(), word(), words.next()) else {
			return Err(io::Error::new(
				io::ErrorKind::InvalidData,
				format!("malformed header: {header:?}"),
			));
		};
		let mut bytes = Vec::new();
		(&mut input).take(length as u64).read_to_end(&mut bytes)?;
		if bytes.len() != length as usize {
			return Err(io::Error::new(
				io::ErrorKind::UnexpectedEof,
				"source shorter than its header",
			));
		}
		let source = String::from_utf8_lossy(&bytes);
		let options = engine::options(f64::from(flags)).map_err(|why| io::Error::new(io::ErrorKind::InvalidData, why))?;
		out.write_all(estree::parse(&source, options).as_bytes())?;
		out.write_all(b"\n")?;
		out.flush()?;
	}
}

fn main() -> ExitCode {
	let args: Vec<String> = std::env::args().skip(1).collect();
	if args.iter().any(|a| a == "--batch") {
		return match batch() {
			Ok(()) => ExitCode::SUCCESS,
			Err(e) => {
				eprintln!("{e}");
				ExitCode::FAILURE
			}
		};
	}
	let mut flags = 0;
	let mut file = None;
	for arg in args {
		match arg.as_str() {
			"--typescript" => flags |= Options::TYPESCRIPT,
			"--erase" => flags |= Options::ERASE,
			"--recover" => flags |= Options::ERROR_RECOVERY,
			"--stylesheet" => flags |= Options::CSS,
			"--svelte" => flags |= Options::SVELTE,
			flag if flag.starts_with("--") => {
				eprintln!("teasel: {flag} is not an option");
				return ExitCode::FAILURE;
			}
			_ => file = Some(arg),
		}
	}
	let Some(file) = file else {
		eprintln!("usage: teasel [--typescript] [--erase] [--recover] [--stylesheet|--svelte] FILE");
		return ExitCode::FAILURE;
	};
	let source = match std::fs::read_to_string(&file) {
		Ok(s) => s,
		Err(e) => {
			eprintln!("{file}: {e}");
			return ExitCode::FAILURE;
		}
	};
	println!("{}", estree::parse(&source, Options(flags)));
	ExitCode::SUCCESS
}
