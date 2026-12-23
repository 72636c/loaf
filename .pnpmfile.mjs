// workerd falls back to x86-64 emulation on Windows on Arm.
// This override ensures installation as a lockfile-pinned dependency.
// workerd has its own postinstall script but that fetches out of band.
// https://github.com/cloudflare/workerd/pull/6486
const readPackage = (pkg) => {
  if (pkg.name === '@cloudflare/workerd-windows-64') {
    pkg.cpu = ['arm64', 'x64'];
  }

  return pkg;
};

export const hooks = { readPackage };
