import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { containerFromAuthority, hostFromAuthority, portFromAuthority, sshPort } from "../src/agents/claudeCode/remoteHost";

const hex = (o: object) => Buffer.from(JSON.stringify(o)).toString("hex");

test("plain Remote-SSH authorities name the host", () => {
  assert.equal(hostFromAuthority("ssh-remote+build-server"), "build-server");
  assert.equal(hostFromAuthority("ssh-remote+build-server.example.com"), "build-server.example.com");
});

test("hex-encoded authorities are decoded", () => {
  assert.equal(hostFromAuthority("ssh-remote+" + hex({ hostName: "GpuBox" })), "GpuBox");
  assert.equal(hostFromAuthority("ssh-remote+" + hex({ hostName: "gpu-box", user: "alice" })), "alice@gpu-box");
  assert.equal(hostFromAuthority("ssh-remote+" + hex({ hostName: "gpu-box", port: 2222 })), "gpu-box");
});

// A port typed into Remote-SSH's connect box: ssh <host> may not go there
test("the port a window reached its host on, when one was given", () => {
  assert.equal(portFromAuthority("ssh-remote+" + hex({ hostName: "gpu-box", user: "alice", port: 2222 })), 2222);
  assert.equal(portFromAuthority("ssh-remote+" + hex({ hostName: "gpu-box", port: "2200" })), 2200);
  assert.equal(portFromAuthority("ssh-remote+" + hex({ hostName: "gpu-box" })), undefined);
  assert.equal(portFromAuthority("ssh-remote+build-server"), undefined);
  assert.equal(portFromAuthority("wsl+Ubuntu"), undefined);
});

// ssh -G (~/.ssh/config applied, nothing connected) runs as a helper of its own, never blocking the core (one core
// serves every window), and once per host and authority while its answer is fresh
test("the port ssh <host> uses: asked without blocking, once per host and authority", { skip: process.platform !== "linux" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-ssh-port-"));
  try {
    const ran = path.join(dir, "ran");
    fs.writeFileSync(path.join(dir, "ssh"), `#!/bin/sh\necho "$*" >> '${ran}'\nsleep 1\nprintf 'user me\\nport 2222\\n'\n`, { mode: 0o755 });
    const env = { ...process.env, PATH: [dir, process.env.PATH ?? ""].join(path.delimiter) };
    const t0 = Date.now();
    const asked = sshPort("gpu-box", "ssh-remote+gpu-box-a", env);
    assert.ok(Date.now() - t0 < 500, "it doesn't wait for ssh");   // (its ssh answers after 1 s; a busy machine spawns slowly)
    const again = sshPort("gpu-box", "ssh-remote+gpu-box-a", env);
    assert.deepEqual([await asked, await again], [2222, 2222]);
    assert.equal(fs.readFileSync(ran, "utf8"), "-G gpu-box\n", "one ssh for both");
    assert.equal(await sshPort("gpu-box", "ssh-remote+gpu-box-a", env), 2222);
    assert.equal(fs.readFileSync(ran, "utf8").split("\n").filter(Boolean).length, 1, "remembered");
    assert.equal(await sshPort("gpu-box", "ssh-remote+gpu-box-b", env), 2222);
    assert.equal(fs.readFileSync(ran, "utf8").split("\n").filter(Boolean).length, 2, "another authority: asked again");
    // (no ssh: no answer)
    assert.equal(await sshPort("gpu-box", "ssh-remote+gpu-box-c", { ...env, PATH: dir + "-none" }), undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("ssh's own port for a host it knows nothing of", { skip: process.platform !== "linux" }, async () => {
  assert.equal(await sshPort("talpy-den-test.invalid", "ssh-remote+talpy-den-test.invalid", process.env), 22, "ssh's own port, nothing connected");
});

test("other remotes and odd names are not SSH hosts", () => {
  assert.equal(hostFromAuthority(undefined), undefined);
  assert.equal(hostFromAuthority("wsl+Ubuntu"), undefined);
  assert.equal(hostFromAuthority("dev-container+abc"), undefined);
  assert.equal(hostFromAuthority("ssh-remote+bad name;rm"), undefined);
});

test("a Dev Containers window's container, as remote.py names it", () => {
  const known = [
    { id: "podman:shop", engine: "podman", name: "shop", folder: "/home/me/shop", cid: "ab".repeat(32), viaDocker: true },
    { id: "docker:api@lab", engine: "docker", name: "api", folder: "/srv/api", host: "lab" },
  ];
  const attached = (name: string) => "attached-container+" + hex({ containerName: "/" + name });
  // its name (listed: the listing's engine, though Dev Containers runs "docker", which is Podman here)
  assert.equal(containerFromAuthority(attached("shop"), known), "podman:shop");
  // not listed: Dev Containers' engine
  assert.equal(containerFromAuthority(attached("new-one"), known, "/usr/bin/podman"), "podman:new-one");
  assert.equal(containerFromAuthority(attached("new-one"), known), "docker:new-one");
  // its id
  assert.equal(containerFromAuthority("attached-container+" + Buffer.from("ab".repeat(6)).toString("hex"), known), "podman:shop");
  // a dev container: its project folder
  assert.equal(containerFromAuthority("dev-container+" + hex({ hostPath: "/home/me/shop", configFile: {} }), known), "podman:shop");
  assert.equal(containerFromAuthority("dev-container+" + hex({ hostPath: "/elsewhere" }), known), "");
  // through Remote-SSH: one on that host
  assert.equal(containerFromAuthority(attached("api") + "@ssh-remote+lab", known), "docker:api@lab");
  assert.equal(containerFromAuthority(attached("api"), known), "docker:api");
  // the engine Dev Containers runs, and the config file of a dev container; more than one fits: not known
  const two = [
    { id: "podman:web", engine: "podman", name: "web" }, { id: "docker:web", engine: "docker", name: "web", viaDocker: true },
    { id: "docker:shop-b", engine: "docker", name: "shop-b", folder: "/home/me/shop", configFile: "/home/me/shop/b/devcontainer.json" },
    { id: "docker:shop-a", engine: "docker", name: "shop-a", folder: "/home/me/shop", configFile: "/home/me/shop/a/devcontainer.json" },
  ];
  assert.equal(containerFromAuthority(attached("web"), two), "docker:web");
  assert.equal(containerFromAuthority(attached("web"), two, "podman"), "podman:web");
  const config = (file: string) => "dev-container+" + hex({ hostPath: "/home/me/shop", configFile: { $mid: 1, fsPath: file, path: file, scheme: "file" } });
  assert.equal(containerFromAuthority(config("/home/me/shop/a/devcontainer.json"), two), "docker:shop-a");
  assert.equal(containerFromAuthority("dev-container+" + hex({ hostPath: "/home/me/shop" }), two), "");
  // a host's list can't make it another place (an SSH destination as a container's id)
  const spoof = [{ id: "root@lab", engine: "docker", name: "web", host: "lab" }, { id: "docker:x@other@lab", engine: "docker", name: "x", host: "lab" }];
  assert.equal(containerFromAuthority(attached("web") + "@ssh-remote+lab", spoof), "docker:web@lab");
  assert.equal(containerFromAuthority(attached("x") + "@ssh-remote+lab", spoof), "docker:x@lab");
  // not a container window
  assert.equal(containerFromAuthority("ssh-remote+lab", known), undefined);
  assert.equal(containerFromAuthority(undefined, known), undefined);
});
