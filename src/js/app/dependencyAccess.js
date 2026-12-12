// One coordinator per download runtime. Acquire synchronously, before any file I/O.
function createDependencyAccess() {
  let readers = 0;
  let changing = false;

  async function change(work, ownReader = 0) {
    if (changing || readers > ownReader) {
      return {
        success: false,
        code: "dependenciesBusy",
        error: "Components are in use",
      };
    }
    changing = true;
    try {
      return await work();
    } finally {
      changing = false;
    }
  }

  async function use(work) {
    if (changing) {
      return {
        success: false,
        code: "dependenciesBusy",
        error: "Component maintenance in progress",
      };
    }
    readers++;
    try {
      // Only the sole consumer may bootstrap a missing media binary.
      return await work((install) => change(install, 1));
    } finally {
      readers--;
    }
  }

  return { use, change: (work) => change(work) };
}

module.exports = { createDependencyAccess };
