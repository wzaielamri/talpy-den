// What a window and the core compare in the hello (hello.ts).

// The protocol: bumped on any change of frames or methods a peer of another build couldn't read
export const PROTOCOL = 1;

// Set by core/esbuild.mjs's define: "test" in the tests' bundle; the service's (Task 9) is buildId's
// "<version>+<hash>" (core/build/buildId.mjs). Unset (a build that doesn't define it): "dev".
declare const TALPY_DEN_BUILD: string | undefined;

// This build: release 2's core serves only a window of exactly its own
export const BUILD: string = typeof TALPY_DEN_BUILD === "string" ? TALPY_DEN_BUILD : "dev";
