// Compile sqlite-vec C sources and link them into the native SQLite addon.
//
// libsqlite3-sys (with the `bundled` feature) sets the DEP_SQLITE3_INCLUDE
// environment variable pointing to its compiled SQLite headers. We use those
// headers so sqlite-vec links against the exact same SQLite version.

fn main() {
    // Path from this crate to the sqlite-vec source tree at the repo root.
    let sqlite_vec_dir = std::path::Path::new("../../../sqlite-vec");

    // libsqlite3-sys emits this via cargo when built with the `bundled` feature.
    let sqlite3_include = std::env::var("DEP_SQLITE3_INCLUDE")
        .expect("DEP_SQLITE3_INCLUDE not set by libsqlite3-sys; is the `bundled` feature enabled?");

    // Only sqlite-vec.c is compiled directly. The other files
    // (diskann, ivf, rescore) are #include'd from within sqlite-vec.c.
    let c_files = [
        "sqlite-vec.c",
    ];

    let mut build = cc::Build::new();
    build
        // Use the same sqlite3.h that libsqlite3-sys compiled against.
        .include(&sqlite3_include)
        // sqlite-vec headers
        .include(&sqlite_vec_dir)
        // Static linking mode.
        .define("SQLITE_CORE", None)
        .define("SQLITE_VEC_STATIC", None)
        .define("SQLITE_VEC_ENABLE_DISKANN", "1")
        .define("SQLITE_VEC_ENABLE_RESCORE", "1")
        .warnings(false)
        .opt_level(3);

    for file in &c_files {
        build.file(sqlite_vec_dir.join(file));
    }

    build.compile("sqlite_vec");

    // Rerun if any sqlite-vec source changes.
    for file in &c_files {
        println!("cargo:rerun-if-changed={}", sqlite_vec_dir.join(file).display());
    }
    println!("cargo:rerun-if-changed={}", sqlite_vec_dir.join("sqlite-vec.h").display());
}
