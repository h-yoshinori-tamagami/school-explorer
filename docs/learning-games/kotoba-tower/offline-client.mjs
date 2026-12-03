const WORKER_URL = new URL("offline.js", import.meta.url);
const ROOT_URL = new URL("./", WORKER_URL);

export function offlineSupported() {
  return "serviceWorker" in navigator && typeof MessageChannel !== "undefined";
}

function askWorker(worker, type, timeout) {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    function finish(callback, value) {
      clearTimeout(timer);
      channel.port1.close();
      callback(value);
    }
    const timer = setTimeout(() => finish(reject, new Error("Offline worker did not reply")), timeout);
    channel.port1.onmessage = ({ data }) => {
      if (!data || data.status === "error") finish(reject, new Error("Offline files could not be saved or read"));
      else finish(resolve, data);
    };
    try {
      worker.postMessage({ type }, [channel.port2]);
    } catch (error) {
      channel.port2.close();
      finish(reject, error);
    }
  });
}

function activatingWorker(registration) {
  const incoming = registration.installing ?? registration.waiting ?? registration.active;
  if (!incoming) {
    return Promise.reject(new Error("Offline worker is unavailable"));
  }
  return new Promise((resolve, reject) => {
    function finish(callback, value) {
      clearTimeout(timer);
      incoming.removeEventListener("statechange", changed);
      callback(value);
    }
    function changed() {
      if (incoming.state === "activated") finish(resolve, incoming);
      if (incoming.state === "redundant") finish(reject, new Error("Offline files could not be installed"));
    }
    const timer = setTimeout(() => finish(reject, new Error("Offline installation timed out")), 60000);
    incoming.addEventListener("statechange", changed);
    changed();
  });
}

export async function readOfflineState() {
  if (!offlineSupported()) return { status: "unsupported" };
  try {
    const registration = await navigator.serviceWorker.getRegistration(ROOT_URL.href);
    if (registration?.scope !== ROOT_URL.href || registration.active?.state !== "activated") {
      return { status: "not-ready" };
    }
    return await askWorker(registration.active, "KOTOBA_READ_OFFLINE", 1800);
  } catch {
    return { status: "not-ready" };
  }
}

export async function prepareOffline() {
  if (!offlineSupported()) throw new Error("Offline play is unsupported");
  const registration = await navigator.serviceWorker.register(WORKER_URL.href, {
    scope: ROOT_URL.href, updateViaCache: "none",
  });
  const previous = registration.active?.state === "activated" ? registration.active : undefined;
  if (previous) await registration.update();
  const worker = await activatingWorker(registration);
  const state = await askWorker(worker, worker === previous
    ? "KOTOBA_SAVE_OFFLINE" : "KOTOBA_READ_OFFLINE", 60000);
  if (state.status !== "ready") throw new Error("Offline files are missing");
  return state;
}
