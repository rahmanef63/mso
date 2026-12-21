fn main() {
    let opts = match mso_sandbox::parse(std::env::args().skip(1)) {
        Ok(opts) => opts,
        Err(msg) => {
            eprintln!("mso-sandbox: {msg}\n{}", mso_sandbox::USAGE);
            std::process::exit(2);
        }
    };
    std::process::exit(mso_sandbox::run(&opts));
}
