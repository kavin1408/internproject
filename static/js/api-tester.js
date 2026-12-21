// Basic JavaScript using fetch() to test Python http.server REST APIs, headers, payloads, XML/JSON, and file buffers

const methodSelect = document.getElementById("methodSelect");
const urlInput = document.getElementById("urlInput");
const acceptSelect = document.getElementById("acceptSelect");
const contentTypeInput = document.getElementById("contentTypeInput");
const authInput = document.getElementById("authInput");
const payloadInput = document.getElementById("payloadInput");
const apiForm = document.getElementById("apiForm");
const clearOutputBtn = document.getElementById("clearOutputBtn");

const sessionBadge = document.getElementById("sessionBadge");
const statusBadge = document.getElementById("statusBadge");
const outMethod = document.getElementById("outMethod");
const outUrl = document.getElementById("outUrl");
const outStatus = document.getElementById("outStatus");
const outReqHeaders = document.getElementById("outReqHeaders");
const outReqPayload = document.getElementById("outReqPayload");
const outResHeaders = document.getElementById("outResHeaders");
const outResBody = document.getElementById("outResBody");

const uploadForm = document.getElementById("uploadForm");
const imageFileInput = document.getElementById("imageFileInput");
const uploadStatusBadge = document.getElementById("uploadStatusBadge");
const uploadResultBox = document.getElementById("uploadResultBox");
const uploadPreviewBox = document.getElementById("uploadPreviewBox");

// Presets showing all required HTTP methods, queries, headers, and JSON/XML demos
const PRESETS = {
  get_all: {
    method: "GET",
    url: "/api/items",
    accept: "application/json",
    payload: "",
  },
  get_xml: {
    method: "GET",
    url: "/api/items",
    accept: "application/xml",
    payload: "",
  },
  get_name: {
    method: "GET",
    url: "/api/items?name=mouse",
    accept: "application/json",
    payload: "",
  },
  get_filter: {
    method: "GET",
    url: "/api/items?price=25.99&quantity=15",
    accept: "application/json",
    payload: "",
  },
  get_one: {
    method: "GET",
    url: "/api/items/1",
    accept: "application/json",
    payload: "",
  },
  post_item: {
    method: "POST",
    url: "/api/items",
    accept: "application/json",
    payload: JSON.stringify({ name: "Webcam HD", price: 59.99, quantity: 10 }, null, 2),
  },
  put_item: {
    method: "PUT",
    url: "/api/items/1",
    accept: "application/json",
    payload: JSON.stringify({ name: "Wireless Mouse Pro", price: 29.99, quantity: 20 }, null, 2),
  },
  patch_item: {
    method: "PATCH",
    url: "/api/items/1",
    accept: "application/json",
    payload: JSON.stringify({ price: 27.5 }, null, 2),
  },
  delete_item: {
    method: "DELETE",
    url: "/api/items/1",
    accept: "application/json",
    payload: "",
  },
  login_admin: {
    method: "POST",
    url: "/api/login",
    accept: "application/json",
    payload: JSON.stringify({ username: "admin", password: "admin123" }, null, 2),
  },
  logout: {
    method: "POST",
    url: "/api/logout",
    accept: "application/json",
    payload: "",
  },
};

function setBadge(el, text, kind) {
  el.textContent = text;
  el.className = `badge badge-${kind}`;
}

function togglePayloadEditable() {
  const method = methodSelect.value;
  const sendsBody = method === "POST" || method === "PUT" || method === "PATCH";
  payloadInput.disabled = !sendsBody;
  if (!sendsBody) {
    payloadInput.placeholder = `${method} requests do not require a JSON request body.`;
  } else {
    payloadInput.placeholder = '{"name": "Monitor", "price": 199.99, "quantity": 5}';
  }
}

async function refreshSessionBadge() {
  try {
    const res = await fetch("/api/me", { credentials: "include" });
    if (res.ok) {
      const me = await res.json();
      setBadge(sessionBadge, `Signed in: ${me.username} (${me.role})`, "success");
    } else {
      setBadge(sessionBadge, "Not signed in (401 on protected routes)", "warn");
    }
  } catch {
    setBadge(sessionBadge, "Session check failed", "error");
  }
}

// Wire preset buttons
document.querySelectorAll("[data-preset]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const preset = PRESETS[btn.getAttribute("data-preset")];
    if (!preset) return;
    methodSelect.value = preset.method;
    urlInput.value = preset.url;
    acceptSelect.value = preset.accept;
    contentTypeInput.value = "application/json";
    payloadInput.value = preset.payload;
    togglePayloadEditable();
  });
});

methodSelect.addEventListener("change", togglePayloadEditable);

clearOutputBtn.addEventListener("click", () => {
  setBadge(statusBadge, "Cleared", "neutral");
  outMethod.textContent = "—";
  outUrl.textContent = "—";
  outStatus.textContent = "—";
  outReqHeaders.textContent = "{}";
  outReqPayload.textContent = "(none)";
  outResHeaders.textContent = "{}";
  outResBody.textContent = 'Click "Send API Request" to inspect the response.';
});

// Send HTTP API Request using fetch()
apiForm.addEventListener("submit", async (e) => {
  e.preventDefault();

  const method = methodSelect.value;
  const url = urlInput.value.trim();
  const accept = acceptSelect.value.trim();
  const contentType = contentTypeInput.value.trim();
  const auth = authInput.value.trim();
  const rawPayload = payloadInput.value.trim();

  // Build outgoing HTTP headers
  const headers = {
    Accept: accept,
  };
  if (auth) {
    headers.Authorization = auth;
  }

  const fetchOptions = {
    method,
    headers,
    // credentials: "include" makes the browser send the HTTP-only Cookie automatically
    credentials: "include",
  };

  let displayedPayload = "(none)";
  if (method === "POST" || method === "PUT" || method === "PATCH") {
    if (contentType) {
      headers["Content-Type"] = contentType;
    }
    if (rawPayload) {
      fetchOptions.body = rawPayload;
      displayedPayload = rawPayload;
    }
  }

  // Record request details shown in the inspector
  const inspectorHeaders = {
    ...headers,
    Cookie: auth ? "(ignored when Authorization header is used)" : "(HTTP-only token cookie sent automatically by browser)",
  };
  outMethod.textContent = method;
  outUrl.textContent = url;
  outReqHeaders.textContent = JSON.stringify(inspectorHeaders, null, 2);
  outReqPayload.textContent = displayedPayload;
  setBadge(statusBadge, "Sending...", "neutral");

  try {
    const res = await fetch(url, fetchOptions);
    const statusText = `${res.status} ${res.statusText || ""}`.trim();
    outStatus.textContent = statusText;

    if (res.status >= 200 && res.status < 300) {
      setBadge(statusBadge, statusText, "success");
    } else if (res.status >= 400 && res.status < 500) {
      setBadge(statusBadge, statusText, "warn");
    } else {
      setBadge(statusBadge, statusText, "error");
    }

    // Collect response headers
    const resHeadersObj = {};
    res.headers.forEach((value, key) => {
      resHeadersObj[key] = value;
    });
    if (url.startsWith("/api/login") || url.startsWith("/api/logout")) {
      resHeadersObj["set-cookie-note"] =
        "HttpOnly Set-Cookie headers are managed by the browser and hidden from document.cookie for security.";
    }
    outResHeaders.textContent = JSON.stringify(resHeadersObj, null, 2);

    // Format JSON responses nicely; keep XML or plain text as returned
    const rawText = await res.text();
    const resContentType = res.headers.get("content-type") || "";
    if (resContentType.includes("application/json")) {
      try {
        outResBody.textContent = JSON.stringify(JSON.parse(rawText), null, 2);
      } catch {
        outResBody.textContent = rawText;
      }
    } else {
      outResBody.textContent = rawText || "(empty response body)";
    }

    // Update session badge whenever login/logout/auth happens
    refreshSessionBadge();
  } catch (err) {
    setBadge(statusBadge, "Network Error", "error");
    outStatus.textContent = "Network Error";
    outResBody.textContent = String(err);
  }
});

// Send File Buffer Upload using FormData (multipart/form-data)
uploadForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const file = imageFileInput.files && imageFileInput.files[0];
  if (!file) {
    setBadge(uploadStatusBadge, "400 Client Check", "warn");
    uploadResultBox.textContent = "Please select an image file first.";
    return;
  }

  const formData = new FormData();
  formData.append("file", file);

  setBadge(uploadStatusBadge, "Uploading...", "neutral");

  try {
    const res = await fetch("/api/upload", {
      method: "POST",
      credentials: "include",
      body: formData,
    });
    const data = await res.json().catch(() => ({}));
    const statusText = `${res.status} ${res.statusText || ""}`.trim();

    if (res.ok) {
      setBadge(uploadStatusBadge, statusText, "success");
    } else if (res.status < 500) {
      setBadge(uploadStatusBadge, statusText, "warn");
    } else {
      setBadge(uploadStatusBadge, statusText, "error");
    }

    uploadResultBox.textContent = JSON.stringify(
      {
        request: {
          method: "POST",
          url: "/api/upload",
          content_type: "multipart/form-data (browser boundary)",
          selected_file: file.name,
          client_size_bytes: file.size,
        },
        response: data,
      },
      null,
      2
    );

    if (res.ok && data.data && data.data.url) {
      uploadPreviewBox.innerHTML = "";
      const img = document.createElement("img");
      img.src = data.data.url;
      img.alt = data.data.filename;
      const caption = document.createElement("span");
      caption.className = "hint";
      caption.textContent = `${data.data.filename} (${data.data.size_bytes} bytes)`;
      uploadPreviewBox.appendChild(img);
      uploadPreviewBox.appendChild(caption);
    }
  } catch (err) {
    setBadge(uploadStatusBadge, "Network Error", "error");
    uploadResultBox.textContent = String(err);
  }
});

togglePayloadEditable();
refreshSessionBadge();
