fn main() -> Result<(), Box<dyn std::error::Error>> {
    // Use a vendored protoc so contributors don't need to install it.
    std::env::set_var("PROTOC", protoc_bin_vendored::protoc_bin_path()?);
    tonic_prost_build::configure()
        .build_client(false)
        .compile_protos(&["../proto/music.proto"], &["../proto"])?;
    println!("cargo:rerun-if-changed=../proto/music.proto");
    Ok(())
}
