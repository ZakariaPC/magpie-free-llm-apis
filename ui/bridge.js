// Bridge shim for the document served by the plugin's local service.
// The launcher page got Magpie's real _magpie/bridge.js; after it navigates
// the frame to 127.0.0.1, this shim keeps the same small API working:
// theme/visibility events, options, reads (providers:list) and copy.
(() => {
  const waiting = new Map();
  let next = 0;
  const themed = [];
  const watched = [];
  const standalone = window.parent === window;

  function meta(name) {
    const node = document.querySelector('meta[name="free-apis-' + name + '"]');
    return node ? node.getAttribute("content") || "" : "";
  }

  function readMetaTokens() {
    try {
      const value = JSON.parse(meta("tokens") || "{}");
      return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    } catch {
      return {};
    }
  }

  function paint(theme) {
    if (!theme) return;
    const root = document.documentElement;
    root.dataset.theme = theme.dark ? "dark" : "light";
    root.style.colorScheme = theme.dark ? "dark" : "light";
    if (theme.lang) root.lang = theme.lang;
    for (const [key, value] of Object.entries(theme.tokens || {})) {
      if (typeof value === "string" && value.trim()) root.style.setProperty("--magpie-" + key, value);
    }
  }

  function call(method, params) {
    if (standalone) return Promise.resolve(undefined);
    const id = ++next;
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      try {
        parent.postMessage({ magpie: 1, id, method, params }, "*");
      } catch (error) {
        waiting.delete(id);
        reject(error);
      }
    });
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const message = event.data;
    if (!message || message.magpie !== 1) return;

    if (message.event === "theme") {
      api.theme = message.data;
      paint(message.data);
      for (const fn of themed) {
        try {
          fn(message.data);
        } catch {
          // A listener cannot break the bridge.
        }
      }
      return;
    }

    if (message.event === "visibility") {
      api.visible = !!(message.data && message.data.visible);
      for (const fn of watched) {
        try {
          fn(api.visible);
        } catch {
          // ignore
        }
      }
      return;
    }

    const wait = waiting.get(message.id);
    if (!wait) return;
    waiting.delete(message.id);
    if (message.error) {
      wait.reject(
        Object.assign(new Error(message.error), typeof message.code === "string" ? { code: message.code } : {}),
      );
    } else {
      wait.resolve(message.result);
    }
  });

  const api = {
    theme: null,
    context: {},
    service: "",
    visible: true,
    onTheme(fn) {
      themed.push(fn);
    },
    onVisibility(fn) {
      watched.push(fn);
    },
    options: {
      get: () => call("options.get"),
      set: (options) => call("options.set", { options }),
    },
    read: (name, params) => call("read", { name, params: params || {} }),
    copy: (text) => call("text.copy", { text: String(text ?? "") }),
    openPlugin: (name) => call("plugin.open", { name }),
    busy() {},
  };

  function fallbackTheme() {
    const theme = { dark: meta("theme") === "dark", lang: meta("lang") || "en", tokens: readMetaTokens() };
    api.theme = theme;
    paint(theme);
    return theme;
  }

  api.ready = call("hello")
    .then((hello) => {
      if (!hello || typeof hello !== "object") return fallbackTheme();
      const { context, service, visible, ...theme } = hello;
      api.theme = theme;
      api.context = context || {};
      api.visible = visible !== false;
      api.service = "";
      if (service) {
        try {
          api.service = new URL(service, location.href).href;
        } catch {
          // none
        }
      }
      paint(theme);
      return theme;
    })
    .catch(() => fallbackTheme());

  window.magpie = api;
})();
