import { useEffect, useRef, useState } from "react";
import gsap from "gsap";

function getViewFromPath(pathname = window.location.pathname) {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  if (normalized === "/inventory") return "inventory";
  if (normalized === "/pdf-data-extractor") return "pdf_extractor";
  if (normalized === "/chat" || normalized.startsWith("/chat/")) return "group_chat";
  if (normalized === "/architecture/monolith") return "monolith";
  if (normalized === "/architecture/microservices") return "microservices";
  if (normalized === "/architecture/cron-jobs") return "cron_jobs";
  if (normalized === "/notifications") return "notifications";
  if (normalized === "/settings") return "settings";
  if (normalized === "/api-docs") return "api_docs";
  if (normalized === "/jwt-tokens") return "jwt_tokens";
  return "dashboard";
}

function getRoomCodeFromPath(pathname = window.location.pathname) {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  if (normalized.startsWith("/chat/")) {
    const rawCode = normalized.slice("/chat/".length);
    try {
      return decodeURIComponent(rawCode).trim().toUpperCase();
    } catch {
      return rawCode.trim().toUpperCase();
    }
  }
  return "";
}

function getPathForView(targetView, roomCode = "") {
  if (targetView === "inventory") return "/inventory";
  if (targetView === "pdf_extractor") return "/pdf-data-extractor";
  if (targetView === "group_chat") {
    return roomCode ? `/chat/${encodeURIComponent(roomCode)}` : "/chat";
  }
  if (targetView === "monolith") return "/architecture/monolith";
  if (targetView === "microservices") return "/architecture/microservices";
  if (targetView === "cron_jobs") return "/architecture/cron-jobs";
  if (targetView === "notifications") return "/notifications";
  if (targetView === "settings") return "/settings";
  if (targetView === "api_docs") return "/api-docs";
  if (targetView === "jwt_tokens") return "/jwt-tokens";
  return "/";
}

const API_DOCS_SERVICES = [
  {
    id: "monolith",
    name: "Main Monolith",
    subtitle: "Inventory, Auth, PDF Extractor, Live Chat & Gateway (app.py)",
    docsUrl: import.meta.env.VITE_MONOLITH_DOCS_URL || "http://127.0.0.1:5000/docs",
    port: ":5000",
  },
  {
    id: "notification",
    name: "Notification Service",
    subtitle: "FastAPI microservice for low-stock alerts & telemetry",
    docsUrl: import.meta.env.VITE_NOTIFICATION_DOCS_URL || "http://127.0.0.1:8001/docs",
    port: ":8001",
  },
  {
    id: "cron",
    name: "Cron Worker",
    subtitle: "APScheduler worker for scheduled inventory checks & reports",
    docsUrl: import.meta.env.VITE_CRON_DOCS_URL || "http://127.0.0.1:8002/docs",
    port: ":8002",
  },
];

function getRoomTokenStorageKey(roomCode) {
  return `inventory_room_token_${String(roomCode || "").trim().toUpperCase()}`;
}

function readStoredRoomToken(roomCode) {
  const key = getRoomTokenStorageKey(roomCode);
  try {
    return sessionStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

function readStoredThemePreference() {
  try {
    const saved = localStorage.getItem("inventory_theme_preference");
    if (saved === "light" || saved === "dark" || saved === "system") {
      return saved;
    }
  } catch {
    // Ignore storage access issues
  }
  return "system";
}

export default function App() {
  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [view, setView] = useState(() => getViewFromPath()); // dashboard | pdf_extractor | group_chat | jwt_tokens
  const [modal, setModal] = useState(null); // null | add | bulk_add | edit | image_upload
  const [modalError, setModalError] = useState("");

  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  // Login & Registration form state
  const [authMode, setAuthMode] = useState("login"); // login | register
  const [username, setUsername] = useState("");
  const [registerEmail, setRegisterEmail] = useState("");
  const [password, setPassword] = useState("");

  // Inventory, pagination, filter & sort state
  const [items, setItems] = useState([]);
  const [search, setSearch] = useState("");
  const [searchField, setSearchField] = useState("search"); // search | name | id | price | quantity
  const [responseFormat, setResponseFormat] = useState("application/json"); // application/json | application/xml
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const [sortBy, setSortBy] = useState("id");
  const [sortDir, setSortDir] = useState("asc");
  const perPage = 10;
  const skipDebounceRef = useRef(true);
  const userRef = useRef(null);
  const authChannelRef = useRef(null);
  const appRootRef = useRef(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkQuantity, setBulkQuantity] = useState("");

  // Single add/edit form state
  const [editingItemId, setEditingItemId] = useState(null);
  const [editingOriginalItem, setEditingOriginalItem] = useState(null);
  const [itemName, setItemName] = useState("");
  const [itemPrice, setItemPrice] = useState("");
  const [itemQuantity, setItemQuantity] = useState("");

  // Bulk add, image buffer upload & live API inspector state
  const [bulkText, setBulkText] = useState("");
  const [uploadFile, setUploadFile] = useState(null);
  const [imageFile, setImageFile] = useState(null);
  const [uploadedImages, setUploadedImages] = useState([]);
  const [isBusy, setIsBusy] = useState(false);
  const [isLoadingItems, setIsLoadingItems] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [copiedKey, setCopiedKey] = useState("");
  const [showApiLog, setShowApiLog] = useState(true);
  const [lastApiLog, setLastApiLog] = useState(null);

  // JWT tokens inspector state (Admin only)
  const [jwtData, setJwtData] = useState(null);

  // PDF Data Extractor state (5 MB max)
  const MAX_PDF_BYTES = 5 * 1024 * 1024;
  const [pdfFile, setPdfFile] = useState(null);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState("");
  const [pdfResult, setPdfResult] = useState(null);
  const [pdfError, setPdfError] = useState("");
  const [pdfWarning, setPdfWarning] = useState("");
  const [pdfTab, setPdfTab] = useState("text"); // text | pages | data
  const [isExtractingPdf, setIsExtractingPdf] = useState(false);
  const [isDraggingPdf, setIsDraggingPdf] = useState(false);
  const [pdfHistory, setPdfHistory] = useState([]);
  const [isLoadingPdfHistory, setIsLoadingPdfHistory] = useState(false);
  const [selectedHistoryPdfId, setSelectedHistoryPdfId] = useState(null);

  // Public & Private Room-Based Live Chat state (/chat and /chat/<room_code>)
  const [activeRoomCode, setActiveRoomCode] = useState(() => getRoomCodeFromPath());
  const [activeRoomInfo, setActiveRoomInfo] = useState(null);
  const [publicRooms, setPublicRooms] = useState([]);
  const [isLoadingRooms, setIsLoadingRooms] = useState(false);
  const [newRoomName, setNewRoomName] = useState("");
  const [newRoomCode, setNewRoomCode] = useState("");
  const [newRoomIsPrivate, setNewRoomIsPrivate] = useState(false);
  const [newRoomPassword, setNewRoomPassword] = useState("");
  const [joinRoomCodeInput, setJoinRoomCodeInput] = useState("");
  const [joinRoomPasswordInput, setJoinRoomPasswordInput] = useState("");
  const [roomTokens, setRoomTokens] = useState({});
  const [needsRoomPassword, setNeedsRoomPassword] = useState(false);
  const [unlockPasswordInput, setUnlockPasswordInput] = useState("");
  const [copiedRoomAction, setCopiedRoomAction] = useState("");
  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [roomParticipants, setRoomParticipants] = useState([]);
  const [typingUsers, setTypingUsers] = useState({});
  const [chatStatus, setChatStatus] = useState("disconnected"); // disconnected | connecting | connected | reconnecting
  const [chatError, setChatError] = useState("");
  const [isLoadingChat, setIsLoadingChat] = useState(false);

  // Sidebar & Architecture (Monolith / Microservices / Cron Jobs / Notifications / Settings) state
  const [archMenuOpen, setArchMenuOpen] = useState(() => {
    const initial = getViewFromPath();
    return initial === "monolith" || initial === "microservices" || initial === "cron_jobs";
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [dashboardSummary, setDashboardSummary] = useState(null);
  const [isLoadingDashboard, setIsLoadingDashboard] = useState(false);
  const [monolithData, setMonolithData] = useState(null);
  const [isLoadingMonolith, setIsLoadingMonolith] = useState(false);
  const [monolithError, setMonolithError] = useState("");
  const [microservicesData, setMicroservicesData] = useState(null);
  const [isLoadingMicroservices, setIsLoadingMicroservices] = useState(false);
  const [microservicesError, setMicroservicesError] = useState("");
  const [isTestingMicroservice, setIsTestingMicroservice] = useState(false);
  const [cronData, setCronData] = useState(null);
  const [isLoadingCron, setIsLoadingCron] = useState(false);
  const [cronError, setCronError] = useState("");
  const [cronBusyAction, setCronBusyAction] = useState(null); // { jobId, action: "toggle" | "run" } | null
  const [notificationsData, setNotificationsData] = useState({ alerts: [], unread_count: 0, service_online: true });
  const [notificationsUnreadOnly, setNotificationsUnreadOnly] = useState(false);
  const [isLoadingNotifications, setIsLoadingNotifications] = useState(false);
  const [settingsData, setSettingsData] = useState(null);
  const [settingsThreshold, setSettingsThreshold] = useState("10");
  const [settingsSiteName, setSettingsSiteName] = useState("Inventory & Architecture Hub");
  const [settingsAutoAlerts, setSettingsAutoAlerts] = useState(true);
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [selectedDocsServiceId, setSelectedDocsServiceId] = useState("monolith");
  const [apiDocsHealth, setApiDocsHealth] = useState({
    monolith: { online: true, error: "" },
    notification: { online: true, error: "" },
    cron: { online: true, error: "" },
  });
  const [isCheckingApiDocs, setIsCheckingApiDocs] = useState(false);
  const [isIframeLoading, setIsIframeLoading] = useState(true);
  const [themePreference, setThemePreference] = useState(() => readStoredThemePreference());
  const [systemPrefersDark, setSystemPrefersDark] = useState(() =>
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
  const isDarkTheme =
    themePreference === "dark" || (themePreference === "system" && systemPrefersDark);

  useEffect(() => {
    try {
      localStorage.setItem("inventory_theme_preference", themePreference);
    } catch {
      // Ignore storage access issues
    }
    if (typeof document !== "undefined") {
      document.documentElement.classList.toggle("dark", isDarkTheme);
    }
  }, [themePreference, isDarkTheme]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    const handleMedia = (e) => setSystemPrefersDark(Boolean(e.matches));
    if (mq) {
      setSystemPrefersDark(Boolean(mq.matches));
      if (typeof mq.addEventListener === "function") {
        mq.addEventListener("change", handleMedia);
      } else if (typeof mq.addListener === "function") {
        mq.addListener(handleMedia);
      }
    }
    const handleStorage = (e) => {
      if (
        e.key === "inventory_theme_preference" &&
        (e.newValue === "light" || e.newValue === "dark" || e.newValue === "system")
      ) {
        setThemePreference(e.newValue);
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("storage", handleStorage);
      if (mq) {
        if (typeof mq.removeEventListener === "function") {
          mq.removeEventListener("change", handleMedia);
        } else if (typeof mq.removeListener === "function") {
          mq.removeListener(handleMedia);
        }
      }
    };
  }, []);

  const chatSocketRef = useRef(null);
  const chatEndRef = useRef(null);
  const typingStopTimerRef = useRef(null);
  const lastTypingSentAtRef = useRef(0);

  function clearAuthState(infoMsg = "", errMsg = "") {
    skipDebounceRef.current = true;
    userRef.current = null;
    if (chatSocketRef.current) {
      chatSocketRef.current.close();
      chatSocketRef.current = null;
    }
    setUser(null);
    setItems([]);
    setSelectedIds([]);
    setSearch("");
    setSearchField("search");
    setResponseFormat("application/json");
    setPage(1);
    setTotalPages(1);
    setTotalItems(0);
    setSortBy("id");
    setSortDir("asc");
    setJwtData(null);
    setUploadedImages([]);
    setPdfFile(null);
    setPdfPreviewUrl("");
    setPdfResult(null);
    setPdfError("");
    setPdfWarning("");
    setPdfHistory([]);
    setSelectedHistoryPdfId(null);
    setPublicRooms([]);
    setChatMessages([]);
    setChatInput("");
    setRoomParticipants([]);
    setTypingUsers({});
    setChatStatus("disconnected");
    setChatError("");
    setNeedsRoomPassword(false);
    setUnlockPasswordInput("");
    setDashboardSummary(null);
    setMonolithData(null);
    setMicroservicesData(null);
    setCronData(null);
    setNotificationsData({ alerts: [], unread_count: 0, service_online: true });
    setSettingsData(null);
    setLastApiLog(null);
    setModal(null);
    setModalError("");
    setView("dashboard");
    setMessage(infoMsg);
    setError(errMsg);
  }

  function broadcastAuthChange(type, extra = {}) {
    const payload = { type, ...extra, ts: Date.now(), nonce: Math.random() };
    if (authChannelRef.current) {
      authChannelRef.current.postMessage(payload);
    }
    try {
      localStorage.setItem("inventory_auth_event", JSON.stringify(payload));
    } catch {
      // Ignore storage errors in restricted browsing modes
    }
  }

  function parseXmlApiResponse(xmlText) {
    const doc = new DOMParser().parseFromString(xmlText, "application/xml");
    const root = doc.documentElement;
    if (!root || root.querySelector("parsererror")) {
      return {};
    }

    const readText = (parent, tag) => {
      const el = parent.querySelector(`:scope > ${tag}`);
      return el ? el.textContent : "";
    };

    const parseItemNode = (node) => ({
      id: Number(readText(node, "id")),
      name: readText(node, "name"),
      price: Number(readText(node, "price")),
      quantity: Number(readText(node, "quantity")),
    });

    const itemsNode = root.querySelector(":scope > items");
    const dataNode = root.querySelector(":scope > data");
    let itemsList = [];
    if (itemsNode) {
      itemsList = Array.from(itemsNode.querySelectorAll(":scope > item")).map(parseItemNode);
    }

    let parsedData = null;
    if (dataNode) {
      const dataItems = Array.from(dataNode.querySelectorAll(":scope > item"));
      if (dataItems.length > 0) {
        parsedData = dataItems.map(parseItemNode);
      } else if (dataNode.querySelector(":scope > id")) {
        parsedData = parseItemNode(dataNode);
      }
    }

    return {
      success: readText(root, "success") === "true",
      message: readText(root, "message"),
      error: readText(root, "error"),
      expired: readText(root, "expired") === "true",
      items: itemsList,
      data: parsedData,
      page: Number(readText(root, "page") || 1),
      per_page: Number(readText(root, "per_page") || 10),
      total: Number(readText(root, "total") || itemsList.length),
      total_pages: Number(readText(root, "total_pages") || 1),
      sort_by: readText(root, "sort_by") || "id",
      sort_dir: readText(root, "sort_dir") || "asc",
    };
  }

  // Shared helper for API calls supporting JSON/XML Accept headers & HTTP-only Cookie
  async function apiRequest(url, options = {}) {
    const isFormData = options.body instanceof FormData;
    const method = (options.method || "GET").toUpperCase();
    const headers = isFormData
      ? { Accept: "application/json", ...(options.headers || {}) }
      : {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(options.headers || {}),
      };

    const res = await fetch(url, {
      credentials: "include",
      ...options,
      headers,
    });

    const rawText = await res.text();
    const resContentType = res.headers.get("content-type") || "";
    let data = {};
    let formattedBody = rawText;

    if (resContentType.includes("application/xml") || resContentType.includes("text/xml")) {
      data = parseXmlApiResponse(rawText);
    } else {
      try {
        data = rawText ? JSON.parse(rawText) : {};
        formattedBody = JSON.stringify(data, null, 2);
      } catch {
        data = {};
      }
    }

    const resHeaders = {};
    res.headers.forEach((val, key) => {
      resHeaders[key] = val;
    });

    if (url !== "/api/me") {
      setLastApiLog({
        method,
        url,
        status: res.status,
        requestHeaders: {
          ...headers,
          Cookie: "(HTTP-only JWT cookie sent automatically)",
        },
        requestPayload: isFormData
          ? "(multipart/form-data binary file buffer)"
          : options.body || "(none)",
        responseHeaders: resHeaders,
        responseBody: formattedBody,
      });
    }

    // Handle missing or expired JWT cookie
    if (res.status === 401 && url !== "/api/login") {
      const wasLoggedIn = Boolean(userRef.current);
      clearAuthState("", data.expired ? "login time out" : "");
      if (wasLoggedIn) {
        broadcastAuthChange("LOGOUT", { expired: Boolean(data.expired) });
      }
      return null;
    }

    return { ok: res.ok, status: res.status, data };
  }

  async function loadItems(
    searchText = search,
    targetPage = page,
    targetSortBy = sortBy,
    targetSortDir = sortDir,
    targetSearchField = searchField,
    targetFormat = responseFormat
  ) {
    const params = new URLSearchParams({
      page: String(targetPage),
      per_page: String(perPage),
      sort_by: targetSortBy,
      sort_dir: targetSortDir,
    });
    if (searchText.trim()) {
      params.set(targetSearchField, searchText.trim());
    }

    setIsLoadingItems(true);
    const result = await apiRequest(`/api/items?${params.toString()}`, {
      headers: { Accept: targetFormat },
    });
    setIsLoadingItems(false);
    if (!result) return;
    if (result.ok) {
      setItems(result.data.items || []);
      setPage(result.data.page || 1);
      setTotalPages(result.data.total_pages || 1);
      setTotalItems(result.data.total ?? 0);
      setSortBy(result.data.sort_by || targetSortBy);
      setSortDir(result.data.sort_dir || targetSortDir);
    } else {
      setError(result.data.error || "Failed to load items.");
    }
  }

  function handleSortChange(nextSortBy, nextSortDir = sortDir) {
    setSortBy(nextSortBy);
    setSortDir(nextSortDir);
    loadItems(search, 1, nextSortBy, nextSortDir);
  }

  function handleHeaderSort(column) {
    const nextDir =
      sortBy === column ? (sortDir === "asc" ? "desc" : "asc") : "asc";
    handleSortChange(column, nextDir);
  }

  function sortIndicator(column) {
    if (sortBy !== column) return "";
    return sortDir === "asc" ? " ▲" : " ▼";
  }

  async function loadJwtTokens(pushRoute = true) {
    const result = await apiRequest("/api/jwt-tokens");
    if (!result) return;
    if (result.ok) {
      setJwtData(result.data);
      if (pushRoute && window.location.pathname !== "/jwt-tokens") {
        window.history.pushState({}, "", "/jwt-tokens");
      }
      setView("jwt_tokens");
    } else {
      if (window.location.pathname === "/jwt-tokens") {
        window.history.replaceState({}, "", "/");
      }
      setView("dashboard");
      setError(result.data.error || "Access denied.");
    }
  }

  async function loadDashboardSummary() {
    setIsLoadingDashboard(true);
    const result = await apiRequest("/api/dashboard/summary");
    setIsLoadingDashboard(false);
    if (result && result.ok) {
      setDashboardSummary(result.data.data || null);
      if (result.data.data?.notification_service) {
        setNotificationsData((prev) => ({
          ...prev,
          unread_count: result.data.data.notification_service.unread_alerts || 0,
        }));
      }
    }
  }

  async function loadApiDocsHealth() {
    setIsCheckingApiDocs(true);
    const result = await apiRequest("/api/dashboard/summary");
    setIsCheckingApiDocs(false);

    if (!result || !result.ok) {
      const msg =
        result?.data?.error ||
        "Main Monolith (:5000) is unavailable. Start app.py and retry.";
      setApiDocsHealth({
        monolith: { online: false, error: msg },
        notification: {
          online: false,
          error: "Cannot verify Notification Service while Main Monolith is offline.",
        },
        cron: {
          online: false,
          error: "Cannot verify Cron Worker while Main Monolith is offline.",
        },
      });
      return;
    }

    const summary = result.data.data || {};
    setDashboardSummary(summary);
    setApiDocsHealth({
      monolith: { online: true, error: "" },
      notification: {
        online: Boolean(summary.notification_service?.online),
        error:
          summary.notification_service?.error ||
          "Notification Service (:8001) is not responding.",
      },
      cron: {
        online: Boolean(summary.cron_worker?.online),
        error:
          summary.cron_worker?.error || "Cron Worker (:8002) is not responding.",
      },
    });
  }

  async function loadMonolithOverview() {
    setIsLoadingMonolith(true);
    setMonolithError("");
    const result = await apiRequest("/api/architecture/monolith");
    setIsLoadingMonolith(false);
    if (result && result.ok) {
      setMonolithData(result.data.data || null);
    } else if (result) {
      const errText = result.data?.error || "Failed to load monolith overview.";
      setMonolithError(errText);
      setError(errText);
    }
  }

  async function loadMicroservicesOverview() {
    setIsLoadingMicroservices(true);
    setMicroservicesError("");
    const result = await apiRequest("/api/architecture/microservices");
    setIsLoadingMicroservices(false);
    if (result && result.ok) {
      setMicroservicesData(result.data.data || null);
      setNotificationsData((prev) => ({
        ...prev,
        unread_count: result.data.data?.unread_count ?? prev.unread_count,
      }));
    } else if (result) {
      const errText = result.data?.error || "Failed to load microservices dashboard.";
      setMicroservicesError(errText);
      setError(errText);
    }
  }

  async function handleTestMicroserviceNotify() {
    setError("");
    setMessage("");
    setIsTestingMicroservice(true);
    const result = await apiRequest("/api/architecture/microservices/test-notify", {
      method: "POST",
      body: JSON.stringify({
        item_name: "Service Ping Test Item",
        quantity: 2,
      }),
    });
    setIsTestingMicroservice(false);
    if (!result) return;
    if (result.ok) {
      setMessage(
        `Notification Microservice responded in ${result.data?.data?.latency_ms ?? 0}ms.`
      );
      await loadMicroservicesOverview();
    } else {
      setError(result.data?.error || "Notification Microservice request failed.");
    }
  }

  async function loadCronJobsOverview() {
    setIsLoadingCron(true);
    setCronError("");
    const result = await apiRequest("/api/architecture/cron-jobs");
    setIsLoadingCron(false);
    if (result && result.ok) {
      setCronData(result.data.data || null);
    } else if (result) {
      const errText = result.data?.error || "Failed to load cron jobs status.";
      setCronError(errText);
      setError(errText);
    }
  }

  async function handleToggleCronJob(jobId) {
    setError("");
    setMessage("");
    setCronBusyAction({ jobId, action: "toggle" });
    const result = await apiRequest(`/api/architecture/cron-jobs/${jobId}/toggle`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    setCronBusyAction(null);
    if (!result) return;
    if (result.ok) {
      setMessage(result.data?.message || "Job state updated.");
      await loadCronJobsOverview();
    } else {
      setError(result.data?.error || "Failed to toggle scheduled job.");
    }
  }

  async function handleRunCronJobNow(jobId) {
    setError("");
    setMessage("");
    setCronBusyAction({ jobId, action: "run" });
    const result = await apiRequest(`/api/architecture/cron-jobs/${jobId}/run`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    setCronBusyAction(null);
    if (!result) return;
    if (result.ok) {
      const exec = result.data?.data?.execution;
      setMessage(exec?.summary || "Scheduled job executed.");
      await loadCronJobsOverview();
      await loadNotificationsList(notificationsUnreadOnly);
    } else {
      setError(result.data?.error || "Failed to run scheduled job.");
    }
  }

  async function loadNotificationsList(unreadOnly = notificationsUnreadOnly) {
    setIsLoadingNotifications(true);
    const result = await apiRequest(
      `/api/notifications?unread_only=${unreadOnly ? "true" : "false"}`
    );
    setIsLoadingNotifications(false);
    if (result && result.ok) {
      setNotificationsData(
        result.data.data || { alerts: [], unread_count: 0, service_online: false }
      );
    } else if (result) {
      setError(result.data?.error || "Failed to fetch notifications.");
    }
  }

  async function handleMarkNotificationRead(alertId) {
    const result = await apiRequest(`/api/notifications/${alertId}/read`, {
      method: "PATCH",
      body: JSON.stringify({}),
    });
    if (result && result.ok) {
      await loadNotificationsList(notificationsUnreadOnly);
    } else if (result) {
      setError(result.data?.error || "Could not mark notification as read.");
    }
  }

  async function handleMarkAllNotificationsRead() {
    const result = await apiRequest("/api/notifications/read-all", {
      method: "POST",
      body: JSON.stringify({}),
    });
    if (result && result.ok) {
      setMessage("All notifications marked as read.");
      await loadNotificationsList(notificationsUnreadOnly);
    } else if (result) {
      setError(result.data?.error || "Could not mark notifications read.");
    }
  }

  async function loadSettingsData() {
    const result = await apiRequest("/api/settings");
    if (result && result.ok) {
      const payload = result.data.data;
      setSettingsData(payload);
      if (payload?.settings) {
        setSettingsThreshold(String(payload.settings.low_stock_threshold ?? 10));
        setSettingsSiteName(payload.settings.site_name || "Inventory & Architecture Hub");
        setSettingsAutoAlerts(Boolean(payload.settings.auto_alerts_enabled));
      }
    } else if (result) {
      setError(result.data?.error || "Failed to load settings.");
    }
  }

  async function handleSaveSettings(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    setIsSavingSettings(true);
    const result = await apiRequest("/api/settings", {
      method: "PUT",
      body: JSON.stringify({
        low_stock_threshold: Number(settingsThreshold),
        site_name: settingsSiteName,
        auto_alerts_enabled: settingsAutoAlerts,
      }),
    });
    setIsSavingSettings(false);
    if (!result) return;
    if (result.ok) {
      setMessage("Application settings saved.");
      await loadSettingsData();
    } else {
      setError(result.data?.error || "Could not save settings.");
    }
  }

  function navigateToView(nextView, pushRoute = true, roomCode = activeRoomCode) {
    const cleanRoomCode =
      nextView === "group_chat" && roomCode ? String(roomCode).trim().toUpperCase() : "";
    const targetPath = getPathForView(nextView, cleanRoomCode);
    if (pushRoute && window.location.pathname !== targetPath) {
      window.history.pushState({}, "", targetPath);
    }
    setMobileMenuOpen(false);
    setError("");
    setMessage("");

    if (nextView === "monolith" || nextView === "microservices" || nextView === "cron_jobs") {
      setArchMenuOpen(true);
    }
    if (nextView === "pdf_extractor") {
      setView("pdf_extractor");
      loadPdfHistory();
      return;
    }
    if (nextView === "group_chat") {
      setActiveRoomCode(cleanRoomCode);
      setView("group_chat");
      return;
    }
    if (nextView === "jwt_tokens") {
      loadJwtTokens(false);
      return;
    }
    if (nextView === "inventory") {
      setView("inventory");
      loadItems(search, page);
      return;
    }
    if (nextView === "monolith") {
      setView("monolith");
      loadMonolithOverview();
      loadItems(search, 1);
      return;
    }
    if (nextView === "microservices") {
      setView("microservices");
      loadMicroservicesOverview();
      return;
    }
    if (nextView === "cron_jobs") {
      setView("cron_jobs");
      loadCronJobsOverview();
      return;
    }
    if (nextView === "notifications") {
      setView("notifications");
      loadNotificationsList(notificationsUnreadOnly);
      return;
    }
    if (nextView === "settings") {
      setView("settings");
      loadSettingsData();
      return;
    }
    if (nextView === "api_docs") {
      setView("api_docs");
      setIsIframeLoading(true);
      loadApiDocsHealth();
      return;
    }
    setView("dashboard");
    loadDashboardSummary();
  }

  async function restoreAuthenticatedView(me) {
    const routeView = getViewFromPath();
    const routeRoom = getRoomCodeFromPath();
    const hasInventoryRole = me?.role !== "User";
    if (hasInventoryRole) {
      await loadItems("", 1);
    }

    if (routeView === "group_chat") {
      setActiveRoomCode(routeRoom);
      setView("group_chat");
    } else if (!hasInventoryRole) {
      if (routeView === "settings") {
        setView("settings");
        await loadSettingsData();
      } else {
        window.history.replaceState({}, "", "/chat");
        setActiveRoomCode("");
        setView("group_chat");
      }
    } else if (routeView === "inventory") {
      setView("inventory");
    } else if (routeView === "monolith") {
      setArchMenuOpen(true);
      setView("monolith");
      await loadMonolithOverview();
    } else if (routeView === "microservices") {
      setArchMenuOpen(true);
      setView("microservices");
      await loadMicroservicesOverview();
    } else if (routeView === "cron_jobs") {
      setArchMenuOpen(true);
      setView("cron_jobs");
      await loadCronJobsOverview();
    } else if (routeView === "notifications") {
      setView("notifications");
      await loadNotificationsList(false);
    } else if (routeView === "settings") {
      setView("settings");
      await loadSettingsData();
    } else if (routeView === "api_docs") {
      setView("api_docs");
      await loadApiDocsHealth();
    } else if (routeView === "pdf_extractor") {
      setView("pdf_extractor");
      await loadPdfHistory();
    } else if (routeView === "jwt_tokens" && me.role === "Admin") {
      await loadJwtTokens(false);
    } else {
      if (routeView === "jwt_tokens") {
        window.history.replaceState({}, "", "/");
      }
      setView("dashboard");
      await loadDashboardSummary();
    }
  }

  async function loadPublicRooms() {
    setIsLoadingRooms(true);
    try {
      const res = await fetch("/api/chat/rooms", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        clearAuthState("", data.expired ? "login time out" : "Please sign in to access Live Chat.");
        return;
      }
      if (res.ok) {
        setPublicRooms(data.data || []);
      } else {
        setChatError(data.error || "Failed to load chat rooms.");
      }
    } catch {
      setChatError("Could not reach chat server to list rooms.");
    } finally {
      setIsLoadingRooms(false);
    }
  }

  function getActiveRoomToken(roomCode) {
    const clean = String(roomCode || "").trim().toUpperCase();
    if (!clean) return "";
    return roomTokens[clean] || readStoredRoomToken(clean);
  }

  function saveRoomAccessToken(roomCode, token) {
    const clean = String(roomCode || "").trim().toUpperCase();
    if (!clean || !token) return;
    try {
      sessionStorage.setItem(getRoomTokenStorageKey(clean), token);
    } catch {
      // Ignore storage errors
    }
    setRoomTokens((prev) => ({ ...prev, [clean]: token }));
  }

  function clearRoomAccessToken(roomCode) {
    const clean = String(roomCode || "").trim().toUpperCase();
    if (!clean) return;
    try {
      sessionStorage.removeItem(getRoomTokenStorageKey(clean));
    } catch {
      // Ignore storage errors
    }
    setRoomTokens((prev) => {
      if (!(clean in prev)) return prev;
      const next = { ...prev };
      delete next[clean];
      return next;
    });
  }

  async function loadRoomDetailsAndMessages(roomCode) {
    setIsLoadingChat(true);
    try {
      const cleanCode = String(roomCode || "").trim().toUpperCase();
      const encodedCode = encodeURIComponent(cleanCode);
      const roomRes = await fetch(`/api/chat/rooms/${encodedCode}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const roomData = await roomRes.json().catch(() => ({}));

      if (roomRes.status === 401) {
        clearAuthState("", roomData.expired ? "login time out" : "Please sign in to access Live Chat.");
        return { ok: false, unauthorized: true };
      }

      if (roomRes.status === 410 || roomData.closed) {
        leaveChatRoom(roomData.error || "Room closed due to 10 minutes of inactivity");
        return { ok: false, closed: true };
      }

      if (!roomRes.ok) {
        setActiveRoomInfo(null);
        setNeedsRoomPassword(false);
        setChatMessages([]);
        setRoomParticipants([]);
        setChatError(roomData.error || `Chat room "${cleanCode}" was not found.`);
        return { ok: false };
      }

      const roomInfo = roomData.data || null;
      setActiveRoomInfo(roomInfo);
      const token = roomInfo?.is_private ? getActiveRoomToken(cleanCode) : "";

      if (roomInfo?.is_private && !token) {
        setNeedsRoomPassword(true);
        setChatMessages([]);
        setRoomParticipants([]);
        return { ok: false, waitPassword: true };
      }

      const msgHeaders = { Accept: "application/json" };
      if (token) {
        msgHeaders["X-Room-Token"] = token;
      }
      const msgRes = await fetch(`/api/chat/rooms/${encodedCode}/messages`, {
        credentials: "include",
        headers: msgHeaders,
      });
      const msgData = await msgRes.json().catch(() => ({}));

      if (msgRes.status === 401) {
        clearAuthState("", msgData.expired ? "login time out" : "Please sign in to access Live Chat.");
        return { ok: false, unauthorized: true };
      }

      if (msgRes.status === 410 || msgData.closed) {
        leaveChatRoom(msgData.error || "Room closed due to 10 minutes of inactivity");
        return { ok: false, closed: true };
      }

      if (msgRes.status === 403 && roomInfo?.is_private) {
        clearRoomAccessToken(cleanCode);
        setNeedsRoomPassword(true);
        setChatMessages([]);
        setRoomParticipants([]);
        setChatError("Enter the room PIN/password to join this private room.");
        return { ok: false, waitPassword: true };
      }

      setNeedsRoomPassword(false);
      if (msgRes.ok) {
        setChatMessages(msgData.data || []);
      } else {
        setChatError(msgData.error || "Failed to load room message history.");
      }
      return { ok: true, token };
    } catch {
      setChatError("Failed to load room details.");
      return { ok: false };
    } finally {
      setIsLoadingChat(false);
    }
  }

  function enterChatRoom(roomCode, preloadedRoom = null) {
    const cleanCode = String(roomCode || "").trim().toUpperCase();
    if (!cleanCode) {
      setChatError("Please enter a valid room code.");
      return;
    }
    setChatError("");
    setNeedsRoomPassword(false);
    setUnlockPasswordInput("");
    setChatMessages([]);
    setRoomParticipants([]);
    setTypingUsers({});
    setActiveRoomInfo(preloadedRoom);
    navigateToView("group_chat", true, cleanCode);
  }

  function leaveChatRoom(redirectError = "") {
    if (chatSocketRef.current) {
      chatSocketRef.current.close();
      chatSocketRef.current = null;
    }
    setChatStatus("disconnected");
    setNeedsRoomPassword(false);
    setUnlockPasswordInput("");
    setChatMessages([]);
    setRoomParticipants([]);
    setTypingUsers({});
    setActiveRoomInfo(null);
    setChatInput("");
    setChatError(typeof redirectError === "string" ? redirectError : "");
    navigateToView("group_chat", true, "");
    loadPublicRooms();
  }

  async function handleCreateRoom(e) {
    e.preventDefault();
    const roomName = newRoomName.trim();
    if (!roomName) {
      setChatError("Please enter a room name.");
      return;
    }
    if (newRoomIsPrivate && !newRoomPassword.trim()) {
      setChatError("Please enter a PIN or password for your private room.");
      return;
    }
    setChatError("");
    try {
      const res = await fetch("/api/chat/rooms", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          room_name: roomName,
          room_code: newRoomCode.trim() || undefined,
          is_private: newRoomIsPrivate,
          password: newRoomIsPrivate ? newRoomPassword.trim() : "",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        clearAuthState("", data.expired ? "login time out" : "Please sign in to create a room.");
        return;
      }
      if (!res.ok) {
        setChatError(data.error || "Failed to create room.");
        return;
      }
      const created = data.data;
      if (created?.room_code && created?.room_token) {
        saveRoomAccessToken(created.room_code, created.room_token);
      }
      setNewRoomName("");
      setNewRoomCode("");
      setNewRoomIsPrivate(false);
      setNewRoomPassword("");
      if (created?.room_code) {
        enterChatRoom(created.room_code, created);
      }
    } catch {
      setChatError("Network error while creating room.");
    }
  }

  async function handleJoinRoomSubmit(e) {
    e.preventDefault();
    const cleanCode = joinRoomCodeInput.trim().toUpperCase();
    if (!cleanCode) {
      setChatError("Please enter a valid room code.");
      return;
    }
    setChatError("");
    try {
      const res = await fetch(`/api/chat/rooms/${encodeURIComponent(cleanCode)}/join`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ password: joinRoomPasswordInput.trim() }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 401) {
        clearAuthState("", data.expired ? "login time out" : "Please sign in to join rooms.");
        return;
      }

      if (res.status === 410 || data.closed) {
        setChatError(data.error || "Room closed due to 10 minutes of inactivity");
        loadPublicRooms();
        return;
      }

      if (res.status === 403 && data.requires_password) {
        if (!joinRoomPasswordInput.trim()) {
          // Room is private and user didn't enter PIN yet -> open room URL to show dedicated PIN prompt
          setJoinRoomCodeInput("");
          enterChatRoom(cleanCode);
          return;
        }
        setChatError(data.error || "Incorrect room PIN/password.");
        return;
      }

      if (!res.ok) {
        setChatError(data.error || "Could not join chat room.");
        return;
      }

      const joinedRoom = data.data;
      if (joinedRoom?.room_token) {
        saveRoomAccessToken(joinedRoom.room_code, joinedRoom.room_token);
      }
      setJoinRoomCodeInput("");
      setJoinRoomPasswordInput("");
      enterChatRoom(joinedRoom.room_code, joinedRoom);
    } catch {
      setChatError("Network error while joining room.");
    }
  }

  async function handleUnlockPrivateRoom(e) {
    e.preventDefault();
    const password = unlockPasswordInput.trim();
    if (!password) {
      setChatError("Please enter the room PIN/password.");
      return;
    }
    setChatError("");
    try {
      const res = await fetch(
        `/api/chat/rooms/${encodeURIComponent(activeRoomCode)}/join`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ password }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        clearAuthState("", data.expired ? "login time out" : "Please sign in to unlock rooms.");
        return;
      }
      if (res.status === 410 || data.closed) {
        leaveChatRoom(data.error || "Room closed due to 10 minutes of inactivity");
        return;
      }
      if (!res.ok) {
        setChatError(data.error || "Incorrect room PIN/password.");
        return;
      }
      if (data.data?.room_token) {
        saveRoomAccessToken(activeRoomCode, data.data.room_token);
      }
      setActiveRoomInfo(data.data || activeRoomInfo);
      setUnlockPasswordInput("");
      setNeedsRoomPassword(false);
    } catch {
      setChatError("Network error while verifying room password.");
    }
  }

  async function handleCopyRoomText(text, key) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
    }
    setCopiedRoomAction(key);
    setTimeout(() => {
      setCopiedRoomAction((prev) => (prev === key ? "" : prev));
    }, 2000);
  }

  function sendTypingSignal(isTyping) {
    const ws = chatSocketRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "typing", is_typing: isTyping }));
    }
  }

  function handleChatInputChange(value) {
    setChatInput(value);
    const now = Date.now();
    if (value.trim()) {
      if (now - lastTypingSentAtRef.current > 800) {
        lastTypingSentAtRef.current = now;
        sendTypingSignal(true);
      }
      if (typingStopTimerRef.current) {
        clearTimeout(typingStopTimerRef.current);
      }
      typingStopTimerRef.current = setTimeout(() => {
        sendTypingSignal(false);
      }, 1800);
    } else {
      if (typingStopTimerRef.current) {
        clearTimeout(typingStopTimerRef.current);
      }
      sendTypingSignal(false);
    }
  }

  function handleSendChatMessage(e) {
    e.preventDefault();
    const trimmed = chatInput.trim();
    if (!trimmed) return;

    const ws = chatSocketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setChatError("Not connected to room WebSocket. Reconnecting...");
      return;
    }

    setChatError("");
    if (typingStopTimerRef.current) {
      clearTimeout(typingStopTimerRef.current);
    }
    sendTypingSignal(false);
    ws.send(JSON.stringify({ type: "message", message_text: trimmed }));
    setChatInput("");
  }

  // Load lobby rooms or connect to authenticated room-scoped WebSocket (/ws/chat?room=...)
  useEffect(() => {
    if (!user || view !== "group_chat") {
      if (chatSocketRef.current) {
        chatSocketRef.current.close();
        chatSocketRef.current = null;
      }
      setChatStatus("disconnected");
      setTypingUsers({});
      return;
    }

    const authUserId = String(user.user_id ?? user.id ?? user.username);

    // Lobby mode: load open public rooms and refresh live participant counts every 5 seconds
    if (!activeRoomCode) {
      if (chatSocketRef.current) {
        chatSocketRef.current.close();
        chatSocketRef.current = null;
      }
      setChatStatus("disconnected");
      setRoomParticipants([]);
      setTypingUsers({});
      loadPublicRooms();
      const pollTimer = setInterval(loadPublicRooms, 5000);
      return () => clearInterval(pollTimer);
    }

    let cancelled = false;
    let reconnectTimer = null;
    let reconnectAttempt = 0;

    async function connectRoomWebSocket() {
      if (cancelled) return;
      setChatStatus(reconnectAttempt > 0 ? "reconnecting" : "connecting");
      const loadStatus = await loadRoomDetailsAndMessages(activeRoomCode);
      if (cancelled || !loadStatus.ok) {
        setChatStatus("disconnected");
        return;
      }

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      let wsUrl = `${protocol}//${window.location.host}/ws/chat?room=${encodeURIComponent(
        activeRoomCode
      )}`;
      if (loadStatus.token) {
        wsUrl += `&room_token=${encodeURIComponent(loadStatus.token)}`;
      }
      const ws = new WebSocket(wsUrl);
      chatSocketRef.current = ws;

      ws.onopen = () => {
        if (cancelled) {
          ws.close();
          return;
        }
        reconnectAttempt = 0;
        setChatStatus("connected");
        setChatError("");
      };

      ws.onmessage = (event) => {
        let payload = null;
        try {
          payload = JSON.parse(event.data);
        } catch {
          return;
        }
        if (!payload || !payload.type) return;

        if (payload.type === "presence") {
          setRoomParticipants(payload.participants || []);
        } else if (payload.type === "user_joined") {
          setRoomParticipants(payload.participants || []);
          if (payload.sender_name && payload.client_id !== authUserId) {
            setChatMessages((prev) => [
              ...prev,
              {
                id: `sys-join-${Date.now()}-${Math.random()}`,
                isSystem: true,
                message_text: `${payload.sender_name} joined the room`,
              },
            ]);
          }
        } else if (payload.type === "user_left") {
          setRoomParticipants(payload.participants || []);
          const typerKey = payload.client_id || payload.sender_name;
          if (typerKey) {
            setTypingUsers((prev) => {
              const next = { ...prev };
              delete next[typerKey];
              return next;
            });
          }
          if (payload.sender_name) {
            setChatMessages((prev) => [
              ...prev,
              {
                id: `sys-left-${Date.now()}-${Math.random()}`,
                isSystem: true,
                message_text: `${payload.sender_name} left the room`,
              },
            ]);
          }
        } else if (payload.type === "new_message" && payload.data) {
          const incoming = payload.data;
          setChatMessages((prev) =>
            prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]
          );
          const typerKey = incoming.sender_id || incoming.sender_name;
          if (typerKey) {
            setTypingUsers((prev) => {
              const next = { ...prev };
              delete next[typerKey];
              return next;
            });
          }
        } else if (payload.type === "typing" && payload.sender_name) {
          const typerKey = payload.client_id || payload.sender_name;
          setTypingUsers((prev) => {
            const next = { ...prev };
            if (payload.is_typing) {
              next[typerKey] = { name: payload.sender_name, ts: Date.now() };
            } else {
              delete next[typerKey];
            }
            return next;
          });
        } else if (payload.type === "error" && payload.error) {
          if (payload.code === "ROOM_CLOSED") {
            cancelled = true;
            leaveChatRoom(payload.error);
            return;
          }
          setChatError(payload.error);
        }
      };

      ws.onclose = () => {
        if (chatSocketRef.current === ws) {
          chatSocketRef.current = null;
        }
        if (cancelled || !userRef.current) return;
        setChatStatus("reconnecting");
        reconnectAttempt += 1;
        const delayMs = Math.min(5000, 1000 * Math.pow(2, reconnectAttempt - 1));
        reconnectTimer = setTimeout(connectRoomWebSocket, delayMs);
      };

      ws.onerror = () => {
        // Error leads to onclose, which handles exponential backoff reconnection
      };
    }

    connectRoomWebSocket();

    // Clean up stale typing indicators after 3 seconds
    const typingSweep = setInterval(() => {
      const cutoff = Date.now() - 3000;
      setTypingUsers((prev) => {
        const entries = Object.entries(prev).filter(([, info]) => (info?.ts || 0) > cutoff);
        return entries.length === Object.keys(prev).length
          ? prev
          : Object.fromEntries(entries);
      });
    }, 1000);

    return () => {
      cancelled = true;
      clearInterval(typingSweep);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
      if (chatSocketRef.current) {
        chatSocketRef.current.close();
        chatSocketRef.current = null;
      }
    };
  }, [user, view, activeRoomCode, roomTokens]);

  // Auto-scroll to newest chat message when messages or typing indicator update
  useEffect(() => {
    if (view === "group_chat" && activeRoomCode) {
      chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [chatMessages, typingUsers, view, activeRoomCode]);

  // Keep userRef synced for cross-tab listeners
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // Sync login/logout across all open tabs immediately
  useEffect(() => {
    async function syncFromCookie(forceReload = false) {
      const res = await fetch("/api/me", { credentials: "include" });
      if (res.ok) {
        const me = await res.json();
        const userChanged =
          !userRef.current ||
          userRef.current.username !== me.username ||
          userRef.current.role !== me.role;
        if (forceReload || userChanged) {
          skipDebounceRef.current = true;
          userRef.current = me;
          setUser(me);
          setError("");
          setMessage("");
          await restoreAuthenticatedView(me);
        }
      } else if (res.status === 401) {
        const data = await res.json().catch(() => ({}));
        if (userRef.current) {
          clearAuthState(
            data.expired ? "" : "You have been logged out.",
            data.expired ? "login time out" : ""
          );
        }
      }
    }

    let lastEventNonce = null;
    function handleAuthEvent(payload) {
      if (!payload || payload.nonce === lastEventNonce) return;
      lastEventNonce = payload.nonce;

      if (payload.type === "LOGIN") {
        syncFromCookie(true);
      } else if (payload.type === "LOGOUT") {
        clearAuthState(
          payload.expired ? "" : "You have been logged out.",
          payload.expired ? "login time out" : ""
        );
      }
    }

    if ("BroadcastChannel" in window) {
      const channel = new BroadcastChannel("inventory_auth");
      authChannelRef.current = channel;
      channel.onmessage = (event) => handleAuthEvent(event.data);
    }

    function onStorage(event) {
      if (event.key === "inventory_auth_event" && event.newValue) {
        try {
          handleAuthEvent(JSON.parse(event.newValue));
        } catch {
          // Ignore malformed event data
        }
      }
    }

    function onTabActive() {
      if (document.visibilityState === "visible") {
        syncFromCookie(false);
      }
    }

    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onTabActive);
    document.addEventListener("visibilitychange", onTabActive);

    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onTabActive);
      document.removeEventListener("visibilitychange", onTabActive);
      if (authChannelRef.current) {
        authChannelRef.current.close();
        authChannelRef.current = null;
      }
    };
  }, []);

  // Check session cookie on initial page load and restore the requested URL view
  useEffect(() => {
    async function checkSession() {
      const result = await apiRequest("/api/me");
      if (result && result.ok) {
        const me = result.data;
        userRef.current = me;
        setUser(me);
        await restoreAuthenticatedView(me);
      }
      setCheckingAuth(false);
    }
    checkSession();
  }, []);

  // Support browser Back/Forward buttons across /, /pdf-data-extractor, /chat, /chat/<code>, and /jwt-tokens
  useEffect(() => {
    function onPopState() {
      const nextView = getViewFromPath();
      const nextRoom = getRoomCodeFromPath();
      if (nextView === "group_chat") {
        setActiveRoomCode(nextRoom);
        setView("group_chat");
        return;
      }
      if (!userRef.current) {
        setView(nextView);
        return;
      }
      navigateToView(nextView, false, "");
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // Debounce live search input by 300ms
  useEffect(() => {
    if (!user || user.role === "User") return;
    if (skipDebounceRef.current) {
      skipDebounceRef.current = false;
      return;
    }

    const timer = setTimeout(() => {
      setSelectedIds([]);
      loadItems(search, 1, sortBy, sortDir, searchField, responseFormat);
    }, 300);

    return () => clearTimeout(timer);
  }, [search, searchField, user]);

  // GSAP screen card and stat card entrance animations
  useEffect(() => {
    if (checkingAuth || !appRootRef.current) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        ".gsap-card",
        { opacity: 0, y: 12 },
        { opacity: 1, y: 0, duration: 0.28, ease: "power2.out" }
      );
      if (document.querySelector(".gsap-stat")) {
        gsap.fromTo(
          ".gsap-stat",
          { opacity: 0, y: 10 },
          {
            opacity: 1,
            y: 0,
            duration: 0.28,
            stagger: 0.05,
            ease: "power2.out",
          }
        );
      }
    }, appRootRef);
    return () => ctx.revert();
  }, [user, view, checkingAuth]);

  // GSAP table row stagger animation when items update
  useEffect(() => {
    if (checkingAuth || isLoadingItems || !appRootRef.current) return;
    const ctx = gsap.context(() => {
      if (document.querySelector(".gsap-row")) {
        gsap.fromTo(
          ".gsap-row",
          { opacity: 0, y: 6 },
          {
            opacity: 1,
            y: 0,
            duration: 0.2,
            stagger: 0.025,
            ease: "power2.out",
            clearProps: "transform",
          }
        );
      }
    }, appRootRef);
    return () => ctx.revert();
  }, [items, view, isLoadingItems, checkingAuth]);

  // GSAP pop-in animation for alert/feedback banners
  useEffect(() => {
    if ((!error && !message) || !appRootRef.current) return;
    const ctx = gsap.context(() => {
      if (document.querySelector(".gsap-alert")) {
        gsap.fromTo(
          ".gsap-alert",
          { opacity: 0, y: -6 },
          { opacity: 1, y: 0, duration: 0.2, ease: "power2.out" }
        );
      }
    }, appRootRef);
    return () => ctx.revert();
  }, [error, message]);

  // GSAP pop-up modal animation + Escape key to close
  useEffect(() => {
    if (!modal || !appRootRef.current) return;

    const ctx = gsap.context(() => {
      if (document.querySelector(".gsap-modal-backdrop")) {
        gsap.fromTo(
          ".gsap-modal-backdrop",
          { opacity: 0 },
          { opacity: 1, duration: 0.18, ease: "power2.out" }
        );
      }
      if (document.querySelector(".gsap-modal")) {
        gsap.fromTo(
          ".gsap-modal",
          { opacity: 0, y: 12, scale: 0.98 },
          { opacity: 1, y: 0, scale: 1, duration: 0.22, ease: "power2.out" }
        );
      }
    }, appRootRef);

    function onKeyDown(e) {
      if (e.key === "Escape") {
        closeModal();
      }
    }
    window.addEventListener("keydown", onKeyDown);

    return () => {
      ctx.revert();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [modal]);

  async function handleLogin(e) {
    e.preventDefault();
    setError("");
    setMessage("");

    const trimmed = username.trim();
    const loginPayload = trimmed.includes("@")
      ? { email: trimmed, password }
      : { username: trimmed, password };

    const result = await apiRequest("/api/login", {
      method: "POST",
      body: JSON.stringify(loginPayload),
    });
    if (!result) return;

    if (result.ok) {
      skipDebounceRef.current = true;
      userRef.current = result.data;
      setUser(result.data);
      setUsername("");
      setPassword("");
      await restoreAuthenticatedView(result.data);
      broadcastAuthChange("LOGIN");
    } else {
      setError(result.data.error || "Invalid credentials.");
    }
  }

  async function handleRegister(e) {
    e.preventDefault();
    setError("");
    setMessage("");

    const result = await apiRequest("/api/register", {
      method: "POST",
      body: JSON.stringify({
        username: username.trim(),
        email: registerEmail.trim(),
        password,
      }),
    });
    if (!result) return;

    if (result.ok) {
      const createdEmail = result.data?.data?.email || registerEmail.trim().toLowerCase();
      setAuthMode("login");
      setUsername(createdEmail);
      setRegisterEmail("");
      setPassword("");
      setMessage("Account created! Sign in with your email and password.");
    } else {
      setError(result.data.error || "Could not create account.");
    }
  }

  async function handleLogout() {
    setError("");
    await fetch("/api/logout", { method: "POST", credentials: "include" });
    if (window.location.pathname !== "/") {
      window.history.pushState({}, "", "/");
    }
    clearAuthState("You have been logged out.", "");
    broadcastAuthChange("LOGOUT", { expired: false });
  }

  async function handleSearch(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    setSelectedIds([]);
    await loadItems(search, 1);
  }

  async function handleClearSearch() {
    skipDebounceRef.current = true;
    setSearch("");
    setSearchField("search");
    setError("");
    setMessage("");
    setSelectedIds([]);
    await loadItems("", 1, sortBy, sortDir, "search", responseFormat);
  }

  function handleFormatChange(nextFormat) {
    setResponseFormat(nextFormat);
    loadItems(search, page, sortBy, sortDir, searchField, nextFormat);
  }

  function closeModal() {
    setModal(null);
    setModalError("");
    setUploadFile(null);
    setImageFile(null);
    setEditingOriginalItem(null);
  }

  function openAddForm() {
    setError("");
    setModalError("");
    setItemName("");
    setItemPrice("");
    setItemQuantity("");
    setModal("add");
  }

  function openBulkAddModal() {
    setError("");
    setModalError("");
    setUploadFile(null);
    setModal("bulk_add");
  }

  async function openImageUploadModal() {
    setError("");
    setModalError("");
    setImageFile(null);
    setModal("image_upload");
    const result = await apiRequest("/api/uploads");
    if (result && result.ok) {
      setUploadedImages(result.data.data || []);
    }
  }

  async function openEditForm(item) {
    setError("");
    setModalError("");
    // Fetch fresh single-item details via GET /api/items/<id>
    const result = await apiRequest(`/api/items/${item.id}`, {
      headers: { Accept: responseFormat },
    });
    const fresh = result && result.ok && result.data?.data ? result.data.data : item;
    setEditingItemId(fresh.id);
    setEditingOriginalItem({
      name: String(fresh.name),
      price: Number(fresh.price),
      quantity: Number(fresh.quantity),
    });
    setItemName(fresh.name);
    setItemPrice(String(fresh.price));
    setItemQuantity(String(fresh.quantity));
    setModal("edit");
  }

  async function handleSaveNewItem(e) {
    e.preventDefault();
    setModalError("");
    const result = await apiRequest("/api/items", {
      method: "POST",
      body: JSON.stringify({
        name: itemName,
        price: itemPrice,
        quantity: itemQuantity,
      }),
    });
    if (!result) return;

    if (result.ok) {
      const savedName = itemName.trim();
      closeModal();
      setMessage(`Added "${savedName}".`);
      await loadItems(search);
    } else {
      setModalError(result.data.error || "Could not add item.");
    }
  }

  async function handleUpdateItem(e) {
    e.preventDefault();
    setModalError("");

    const trimmedName = itemName.trim();
    const numericPrice = Number(itemPrice);
    const numericQty = Number(itemQuantity);

    const patchBody = {};
    if (!editingOriginalItem || trimmedName !== editingOriginalItem.name) {
      patchBody.name = itemName;
    }
    if (!editingOriginalItem || numericPrice !== editingOriginalItem.price) {
      patchBody.price = itemPrice;
    }
    if (!editingOriginalItem || numericQty !== editingOriginalItem.quantity) {
      patchBody.quantity = itemQuantity;
    }

    const changedCount = Object.keys(patchBody).length;
    const usePatch = changedCount > 0 && changedCount < 3;
    const method = usePatch ? "PATCH" : "PUT";
    const body = usePatch
      ? patchBody
      : { name: itemName, price: itemPrice, quantity: itemQuantity };

    const result = await apiRequest(`/api/items/${editingItemId}`, {
      method,
      body: JSON.stringify(body),
    });
    if (!result) return;

    if (result.ok) {
      closeModal();
      setMessage(
        `${usePatch ? "Partially updated (PATCH)" : "Updated (PUT)"} "${trimmedName}".`
      );
      await loadItems(search);
    } else {
      setModalError(result.data.error || "Could not update item.");
    }
  }

  async function handleImageBufferUpload(e) {
    e.preventDefault();
    setModalError("");
    if (!imageFile) {
      setModalError("Please select an image file (.png, .jpg, .jpeg, .gif, .webp).");
      return;
    }

    setIsBusy(true);
    const formData = new FormData();
    formData.append("file", imageFile);

    const result = await apiRequest("/api/upload", {
      method: "POST",
      body: formData,
    });
    setIsBusy(false);
    if (!result) return;

    if (result.ok) {
      setImageFile(null);
      setMessage(
        `Uploaded "${result.data.data?.filename}" (${result.data.data?.size_bytes} bytes binary buffer).`
      );
      const listRes = await apiRequest("/api/uploads");
      if (listRes && listRes.ok) {
        setUploadedImages(listRes.data.data || []);
      }
    } else {
      setModalError(result.data.error || "Image upload failed.");
    }
  }

  async function handleDeleteItem(itemId) {
    if (!window.confirm("Delete this item?")) return;
    setError("");
    setMessage("");
    const result = await apiRequest(`/api/items/${itemId}`, {
      method: "DELETE",
    });
    if (!result) return;

    if (result.ok) {
      setSelectedIds((prev) => prev.filter((id) => id !== itemId));
      await loadItems(search);
    } else {
      setError(result.data.error || "Could not delete item.");
    }
  }

  async function handleBulkAdd(e) {
    e.preventDefault();
    setModalError("");
    const result = await apiRequest("/api/items/bulk", {
      method: "POST",
      body: JSON.stringify({ items_text: bulkText }),
    });
    if (!result) return;

    if (result.ok) {
      setBulkText("");
      closeModal();
      setMessage(result.data.message);
      await loadItems(search);
    } else {
      setModalError(result.data.error || "Bulk add failed.");
    }
  }

  async function handleBulkFileUpload(e) {
    e.preventDefault();
    setModalError("");
    if (!uploadFile) {
      setModalError("Please choose a .json, .xlsx, or .xls file.");
      return;
    }

    setIsBusy(true);
    const formData = new FormData();
    formData.append("file", uploadFile);

    const result = await apiRequest("/api/items/bulk-upload", {
      method: "POST",
      body: formData,
    });
    setIsBusy(false);
    if (!result) return;

    if (result.ok) {
      closeModal();
      setMessage(result.data.message);
      await loadItems(search);
    } else {
      setModalError(result.data.error || "File upload failed.");
    }
  }

  const allOnPageSelected =
    items.length > 0 && items.every((item) => selectedIds.includes(item.id));
  const allAcrossPagesSelected =
    totalItems > 0 && selectedIds.length >= totalItems;

  function toggleSelectId(id) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function toggleSelectPage() {
    const pageIds = items.map((item) => item.id);
    if (allOnPageSelected) {
      setSelectedIds((prev) => prev.filter((id) => !pageIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  }

  async function toggleSelectAllPages() {
    if (allAcrossPagesSelected) {
      setSelectedIds([]);
      return;
    }

    const params = new URLSearchParams();
    if (search.trim()) {
      params.set("search", search.trim());
    }
    const query = params.toString() ? `?${params.toString()}` : "";
    const result = await apiRequest(`/api/items/ids${query}`);
    if (!result) return;

    if (result.ok) {
      setSelectedIds(result.data.ids || []);
    } else {
      setError(result.data.error || "Could not select all items.");
    }
  }

  async function handleBulkAction(action) {
    setError("");
    setMessage("");

    if (action === "delete" && selectedIds.length > 0) {
      if (!window.confirm("Delete all selected items?")) return;
    }

    setIsBusy(true);
    const result = await apiRequest("/api/items/bulk-action", {
      method: "POST",
      body: JSON.stringify({
        action,
        item_ids: selectedIds,
        new_quantity: bulkQuantity,
      }),
    });
    setIsBusy(false);
    if (!result) return;

    if (result.ok) {
      setSelectedIds([]);
      setMessage(result.data.message);
      setBulkQuantity("");
      await loadItems(search);
    } else {
      setError(result.data.error || "Bulk action failed.");
    }
  }

  async function handleQuickQuantityStep(item, delta) {
    const nextQty = Math.max(0, Number(item.quantity) + delta);
    if (nextQty === Number(item.quantity)) return;

    setError("");
    // Partial update using PATCH /api/items/<id> (sends only quantity)
    const result = await apiRequest(`/api/items/${item.id}`, {
      method: "PATCH",
      body: JSON.stringify({ quantity: nextQty }),
    });
    if (!result) return;

    if (result.ok) {
      setItems((prev) =>
        prev.map((row) =>
          row.id === item.id ? { ...row, quantity: nextQty } : row
        )
      );
      setMessage(`Updated "${item.name}" quantity to ${nextQty} via PATCH.`);
    } else {
      setError(result.data.error || "Could not update quantity.");
    }
  }

  function handleFileDrop(e) {
    e.preventDefault();
    setIsDraggingFile(false);
    const dropped = e.dataTransfer?.files?.[0];
    if (dropped) {
      setUploadFile(dropped);
      setError("");
    }
  }

  function fillSampleBulkText() {
    setBulkText(
      "Wireless Charger, 24.99, 18\nDesk Organizer, 16.50, 22\nBlue Light Glasses, 19.00, 9"
    );
  }

  async function handleCopyToken(text, key) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(""), 1500);
    } catch {
      // Ignore clipboard errors in restricted browsers
    }
  }

  // Revoke previous Blob preview URL when replaced or unmounted
  useEffect(() => {
    return () => {
      if (pdfPreviewUrl && pdfPreviewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(pdfPreviewUrl);
      }
    };
  }, [pdfPreviewUrl]);

  function formatFileSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function clearPdfExtractor() {
    setPdfFile(null);
    setPdfPreviewUrl("");
    setPdfResult(null);
    setPdfError("");
    setPdfWarning("");
    setSelectedHistoryPdfId(null);
    setPdfTab("text");
  }

  async function loadPdfHistory() {
    setIsLoadingPdfHistory(true);
    const result = await apiRequest("/api/pdfs");
    setIsLoadingPdfHistory(false);
    if (result && result.ok) {
      setPdfHistory(result.data.data || []);
    }
  }

  async function handleSelectPdfHistory(row, preserveWarning = false) {
    setPdfError("");
    if (!preserveWarning) {
      setPdfWarning("");
    }
    setPdfFile(null);
    setSelectedHistoryPdfId(row.id);
    setIsExtractingPdf(true);
    const result = await apiRequest(`/api/pdfs/${row.id}`);
    setIsExtractingPdf(false);
    if (!result) return;

    if (result.ok && result.data?.data) {
      const loaded = result.data.data;
      setPdfResult(loaded);
      setPdfPreviewUrl(loaded.preview_url || row.preview_url || "");
    } else {
      setPdfError(result.data?.error || "Could not load uploaded PDF.");
    }
  }

  async function extractPdfData(fileToExtract = pdfFile) {
    if (!fileToExtract) {
      setPdfError("Please select a valid PDF file first.");
      return;
    }

    setPdfError("");
    setPdfWarning("");
    setIsExtractingPdf(true);
    const formData = new FormData();
    formData.append("file", fileToExtract);

    const result = await apiRequest("/api/pdf-extract", {
      method: "POST",
      body: formData,
    });
    setIsExtractingPdf(false);
    if (!result) return;

    if (result.ok && result.data?.data) {
      const extracted = result.data.data;
      setPdfResult(extracted);
      setSelectedHistoryPdfId(extracted.id || null);
      if (extracted.preview_url) {
        setPdfPreviewUrl(extracted.preview_url);
      }
      loadPdfHistory();
    } else if (result.status === 409 || result.data?.duplicate) {
      const existing = result.data?.existing;
      setPdfWarning(
        result.data?.error ||
        "Duplicate PDF skipped: this file has already been uploaded."
      );
      setPdfFile(null);
      if (existing) {
        setPdfResult(existing);
        setSelectedHistoryPdfId(existing.id || null);
        setPdfPreviewUrl(existing.preview_url || "");
      }
      loadPdfHistory();
    } else {
      setPdfResult(null);
      setPdfError(result.data?.error || "Failed to extract PDF data.");
    }
  }

  async function handlePdfSelect(selected) {
    if (!selected) return;
    setPdfError("");
    setPdfWarning("");
    setPdfResult(null);

    const lowerName = selected.name.toLowerCase();
    if (!lowerName.endsWith(".pdf")) {
      setPdfFile(null);
      setPdfPreviewUrl("");
      setPdfError("Invalid file type. Only .pdf files are allowed.");
      return;
    }

    if (
      selected.type &&
      selected.type !== "application/pdf" &&
      selected.type !== "application/x-pdf"
    ) {
      setPdfFile(null);
      setPdfPreviewUrl("");
      setPdfError(`Invalid MIME type (${selected.type}). Expected application/pdf.`);
      return;
    }

    if (selected.size === 0) {
      setPdfFile(null);
      setPdfPreviewUrl("");
      setPdfError("Selected PDF file is empty (0 bytes).");
      return;
    }

    if (selected.size > MAX_PDF_BYTES) {
      setPdfFile(null);
      setPdfPreviewUrl("");
      setPdfError(
        `File is too large (${formatFileSize(selected.size)}). Maximum allowed size is 5 MB.`
      );
      return;
    }

    try {
      const headerText = await selected.slice(0, 1024).text();
      if (!headerText.includes("%PDF-")) {
        setPdfFile(null);
        setPdfPreviewUrl("");
        setPdfError("Invalid PDF signature. File header does not start with %PDF-.");
        return;
      }
    } catch {
      // Allow server-side validation if slice reading fails
    }

    // Check existing Uploaded PDFs list for same filename and size before uploading
    const existingMatch = pdfHistory.find(
      (row) =>
        row.filename.toLowerCase() === selected.name.toLowerCase() &&
        Number(row.size_bytes) === selected.size
    );
    if (existingMatch) {
      setPdfWarning(
        `Duplicate PDF skipped: "${existingMatch.filename}" (${formatFileSize(existingMatch.size_bytes)}) is already uploaded. Showing the existing entry.`
      );
      await handleSelectPdfHistory(existingMatch, true);
      return;
    }

    const previewBlobUrl = URL.createObjectURL(selected);
    setPdfFile(selected);
    setPdfPreviewUrl(previewBlobUrl);
    await extractPdfData(selected);
  }

  function handlePdfDrop(e) {
    e.preventDefault();
    setIsDraggingPdf(false);
    const dropped = e.dataTransfer?.files?.[0];
    if (dropped) {
      handlePdfSelect(dropped);
    }
  }

  function downloadExtractedFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function quickFillAccount(demoUser, demoPass) {
    setAuthMode("login");
    setUsername(demoUser);
    setPassword(demoPass);
    setError("");
    setMessage("");
  }

  function renderThemeSwitcher() {
    return (
      <div
        role="group"
        aria-label="Theme preference"
        className="inline-flex items-center rounded-full p-1 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 gap-1"
      >
        <button
          type="button"
          onClick={() => setThemePreference("light")}
          aria-label="Light mode"
          title="Light mode"
          aria-pressed={!isDarkTheme}
          className={`inline-flex items-center justify-center w-7 h-7 rounded-full transition cursor-pointer ${
            !isDarkTheme
              ? "bg-white text-amber-500 shadow-xs"
              : "text-slate-400 hover:text-slate-200"
          }`}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="w-4 h-4"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
          </svg>
        </button>
        <button
          type="button"
          onClick={() => setThemePreference("dark")}
          aria-label="Dark mode"
          title="Dark mode"
          aria-pressed={isDarkTheme}
          className={`inline-flex items-center justify-center w-7 h-7 rounded-full transition cursor-pointer ${
            isDarkTheme
              ? "bg-blue-600 text-white shadow-xs"
              : "text-slate-500 hover:text-slate-900"
          }`}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="w-4 h-4"
            aria-hidden="true"
          >
            <path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79Z" />
          </svg>
        </button>
      </div>
    );
  }

  const pageShell = "min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 py-8 px-4";
  const cardWide =
    "gsap-card max-w-6xl mx-auto bg-white dark:bg-slate-900 p-6 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800";
  const inputClass =
    "w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 bg-white dark:bg-slate-900 transition focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500";
  const btnPrimary =
    "px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 shadow-xs transition active:scale-[0.98] disabled:opacity-50 cursor-pointer";
  const btnAccent =
    "px-4 py-2 rounded-lg text-sm font-medium bg-slate-800 text-white hover:bg-slate-900 shadow-xs transition active:scale-[0.98] disabled:opacity-50 cursor-pointer";
  const btnSecondary =
    "px-3.5 py-2 rounded-lg text-sm font-medium bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition active:scale-[0.98] disabled:opacity-50 cursor-pointer";
  const btnEdit =
    "px-2.5 py-1 rounded-md text-xs font-medium bg-amber-500 text-white hover:bg-amber-600 transition active:scale-[0.98] disabled:opacity-50 cursor-pointer";
  const btnDelete =
    "px-2.5 py-1 rounded-md text-xs font-medium bg-red-600 text-white hover:bg-red-700 transition active:scale-[0.98] disabled:opacity-50 cursor-pointer";
  const btnLogout =
    "px-3.5 py-2 rounded-lg text-sm font-medium bg-slate-700 text-white hover:bg-slate-800 transition active:scale-[0.98] cursor-pointer";
  const roleBadgeMap = {
    Admin: "bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800",
    Guest: "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800",
    Viewer: "bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800",
    User: "bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800",
  };
  const roleBadge = `ml-2 inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold ${roleBadgeMap[user?.role] || "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
    }`;
  const errorBox =
    "gsap-alert mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-sm flex items-center justify-between gap-2";
  const infoBox =
    "gsap-alert mb-4 p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-sm flex items-center justify-between gap-2";

  if (checkingAuth) {
    return (
      <div className={pageShell}>
        <div className="max-w-md mx-auto mt-20 bg-white dark:bg-slate-900 p-8 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 text-center">
          <div className="w-7 h-7 mx-auto mb-3 rounded-full border-3 border-slate-200 dark:border-slate-800 border-t-blue-600 animate-spin" />
          <p className="text-slate-500 dark:text-slate-400 text-sm">Verifying session...</p>
        </div>
      </div>
    );
  }

  // Login & Registration screen (JWT HTTP-only cookie required for Inventory & Live Chat)
  if (!user) {
    const requestedChat = view === "group_chat";
    const authNavTabClass = (active) =>
      `flex-1 text-center px-3 py-2 rounded-lg text-xs font-semibold transition cursor-pointer ${active
        ? "bg-blue-600 text-white shadow-xs"
        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
      }`;

    return (
      <div ref={appRootRef} className={pageShell}>
        <div className="gsap-card max-w-md mx-auto mt-10 bg-white dark:bg-slate-900 p-8 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between gap-2 mb-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Theme ({isDarkTheme ? "Dark" : "Light"})
            </span>
            {renderThemeSwitcher(true)}
          </div>
          {/* Auth Page Navigation Menu */}
          <nav
            aria-label="Authentication section menu"
            className="flex items-center gap-1.5 p-1.5 mb-5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800"
          >
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                setAuthMode("login");
                setError("");
                setMessage("");
                navigateToView("dashboard", true, "");
              }}
              className={authNavTabClass(!requestedChat)}
            >
              Inventory Management
            </a>
            <a
              href="/chat"
              onClick={(e) => {
                e.preventDefault();
                setError("");
                setMessage("");
                navigateToView("group_chat", true, "");
              }}
              className={authNavTabClass(requestedChat)}
            >
              Live Chat
            </a>
          </nav>

          <div className="mb-5">
            <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
              {requestedChat ? "Live Chat" : "Inventory Management"}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              {requestedChat
                ? authMode === "register"
                  ? "Create an account to access Live Chat"
                  : "Sign in with your email and password to join Live Chat"
                : "Sign in with your Inventory account credentials"}
            </p>
          </div>

          {/* Auth Mode Switcher (Sign In / Create Account) on Live Chat */}
          {requestedChat && (
            <div className="grid grid-cols-2 gap-1.5 p-1 mb-5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setAuthMode("login");
                  setError("");
                  setMessage("");
                }}
                className={`py-2 rounded-lg text-xs font-semibold transition cursor-pointer ${authMode === "login"
                    ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                  }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode("register");
                  setError("");
                  setMessage("");
                  setUsername("");
                  setRegisterEmail("");
                  setPassword("");
                }}
                className={`py-2 rounded-lg text-xs font-semibold transition cursor-pointer ${authMode === "register"
                    ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                  }`}
              >
                Create Account
              </button>
            </div>
          )}

          {error && (
            <div className={errorBox}>
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError("")}
                className="text-red-500 dark:text-red-400 hover:text-red-800 font-bold cursor-pointer"
                aria-label="Dismiss error"
              >
                ×
              </button>
            </div>
          )}
          {message && (
            <div className={infoBox}>
              <span>{message}</span>
              <button
                type="button"
                onClick={() => setMessage("")}
                className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-900 font-bold cursor-pointer"
                aria-label="Dismiss message"
              >
                ×
              </button>
            </div>
          )}

          {requestedChat && authMode === "register" ? (
            <form onSubmit={handleRegister} className="space-y-4">
              <div>
                <label
                  htmlFor="reg-username"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Username
                </label>
                <input
                  id="reg-username"
                  type="text"
                  minLength={2}
                  maxLength={40}
                  className={inputClass}
                  placeholder="Choose a display username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                />
              </div>

              <div>
                <label
                  htmlFor="reg-email"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Email
                </label>
                <input
                  id="reg-email"
                  type="email"
                  className={inputClass}
                  placeholder="you@example.com"
                  value={registerEmail}
                  onChange={(e) => setRegisterEmail(e.target.value)}
                  required
                />
              </div>

              <div>
                <label
                  htmlFor="reg-password"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="reg-password"
                    type={showPassword ? "text" : "password"}
                    minLength={6}
                    className={`${inputClass} pr-16`}
                    placeholder="At least 6 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 px-2 py-0.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
              </div>

              <button type="submit" className={`${btnPrimary} w-full py-2.5`}>
                Create Account
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label
                  htmlFor="username"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  {requestedChat ? "Email" : "Username"}
                </label>
                <input
                  id="username"
                  type={requestedChat ? "email" : "text"}
                  className={inputClass}
                  placeholder={requestedChat ? "you@example.com" : "Enter username"}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                />
              </div>

              <div>
                <label
                  htmlFor="password"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    className={`${inputClass} pr-16`}
                    placeholder="Enter password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 px-2 py-0.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
              </div>

              <button type="submit" className={`${btnPrimary} w-full py-2.5`}>
                Sign In
              </button>
            </form>
          )}

          {!requestedChat && (
            <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800">
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-2.5">
                Demo Inventory Accounts (Click to Fill)
              </p>
              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={() => quickFillAccount("admin", "admin123")}
                  className={`flex items-center justify-between px-3 py-2 rounded-lg border text-left text-xs transition cursor-pointer ${username === "admin"
                    ? "bg-blue-50 dark:bg-blue-950/50 border-blue-400 text-blue-900 dark:text-blue-200"
                    : "bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    }`}
                >
                  <span>
                    <strong>Admin</strong> (<code>admin</code> / <code>admin123</code>)
                  </span>
                  <span className="text-blue-700 dark:text-blue-300 font-medium">Full Access</span>
                </button>
                <button
                  type="button"
                  onClick={() => quickFillAccount("user1", "guest123")}
                  className={`flex items-center justify-between px-3 py-2 rounded-lg border text-left text-xs transition cursor-pointer ${username === "user1"
                    ? "bg-emerald-50 dark:bg-emerald-950/50 border-emerald-400 text-emerald-900 dark:text-emerald-200"
                    : "bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    }`}
                >
                  <span>
                    <strong>User 1 (Guest)</strong> (<code>user1</code> /{" "}
                    <code>guest123</code>)
                  </span>
                  <span className="text-emerald-700 dark:text-emerald-300 font-medium">View + Add</span>
                </button>
                <button
                  type="button"
                  onClick={() => quickFillAccount("user2", "guest123")}
                  className={`flex items-center justify-between px-3 py-2 rounded-lg border text-left text-xs transition cursor-pointer ${username === "user2"
                    ? "bg-amber-50 dark:bg-amber-950/50 border-amber-400 text-amber-900 dark:text-amber-200"
                    : "bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    }`}
                >
                  <span>
                    <strong>User 2 (Viewer)</strong> (<code>user2</code> /{" "}
                    <code>guest123</code>)
                  </span>
                  <span className="text-amber-700 dark:text-amber-300 font-medium">View Only</span>
                </button>
              </div>
              <p className="mt-2.5 text-[11px] text-slate-400 text-center">
                Additional Admin account: <code>sa</code> / <code>admin123</code>
              </p>
              <div className="mt-3 text-center">
                <a
                  href="/api-tester"
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Open API Testing Lab (/api-tester)
                </a>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  const isAdmin = user?.role === "Admin";
  const canAdd = user?.role === "Admin" || user?.role === "Guest";
  const hasInventoryRole = user?.role !== "User";

  function renderStatusBadge(status, label) {
    const normalized = String(status || "").toLowerCase();
    const isOk =
      normalized === "online" ||
      normalized === "healthy" ||
      normalized === "success" ||
      normalized === "active" ||
      normalized === "running";
    const isWarn =
      normalized === "paused" ||
      normalized === "degraded" ||
      normalized === "warning";
    const isErr =
      normalized === "offline" ||
      normalized === "failed" ||
      normalized === "error";

    const pillClasses = isOk
      ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
      : isWarn
        ? "bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800"
        : isErr
          ? "bg-red-50 dark:bg-red-950/50 text-red-800 dark:text-red-300 border-red-200 dark:border-red-800"
          : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800";
    const dotClasses = isOk
      ? "bg-emerald-500"
      : isWarn
        ? "bg-amber-500"
        : isErr
          ? "bg-red-500"
          : "bg-slate-400";

    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border whitespace-nowrap ${pillClasses}`}
      >
        <span className={`w-2 h-2 rounded-full ${dotClasses}`} aria-hidden="true" />
        <span>{label || status}</span>
      </span>
    );
  }

  function renderArchLoadingState(label) {
    return (
      <div className="space-y-6 py-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/70 animate-pulse space-y-2.5"
            >
              <div className="h-3 w-24 rounded bg-slate-200 dark:bg-slate-700" />
              <div className="h-6 w-20 rounded bg-slate-200 dark:bg-slate-700" />
              <div className="h-2.5 w-32 rounded bg-slate-200 dark:bg-slate-700" />
            </div>
          ))}
        </div>
        <div className="p-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/50 text-center">
          <div className="w-6 h-6 mx-auto mb-2.5 rounded-full border-2 border-slate-300 dark:border-slate-700 border-t-blue-600 animate-spin" />
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300">{label}</p>
        </div>
      </div>
    );
  }

  function renderArchErrorState(title, errText, onRetry) {
    return (
      <div className="p-6 rounded-xl border border-red-200 dark:border-red-800 bg-red-50/70 dark:bg-red-950/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-red-900 dark:text-red-200">{title}</p>
          <p className="text-xs text-red-700 dark:text-red-300 mt-1">{errText}</p>
        </div>
        <button
          type="button"
          onClick={onRetry}
          className="px-4 py-2 rounded-lg text-xs font-semibold bg-white dark:bg-slate-900 text-red-700 dark:text-red-300 border border-red-300 dark:border-red-700 hover:bg-red-50 dark:hover:bg-red-950/70 transition cursor-pointer shrink-0"
        >
          Retry Request
        </button>
      </div>
    );
  }

  function renderDiagramFlow(steps, caption) {
    return (
      <section className="p-5 rounded-xl bg-slate-50/80 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-800 mb-6">
        <div className="flex items-center justify-between gap-2 mb-3.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Architecture Request Flow
          </h2>
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            {steps.length}-Stage Pipeline
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {steps.map((step, idx) => (
            <div key={step.title} className="relative flex items-stretch">
              <div
                className={`w-full p-3.5 rounded-xl border text-left shadow-2xs flex flex-col justify-between ${step.tone === "blue"
                    ? "bg-blue-50/90 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800 text-blue-950 dark:text-blue-200"
                    : step.tone === "emerald"
                      ? "bg-emerald-50/90 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-950 dark:text-emerald-200"
                      : step.tone === "amber"
                        ? "bg-amber-50/90 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800 text-amber-950 dark:text-amber-200"
                        : "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                  }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-[10px] font-mono font-bold uppercase tracking-wider opacity-65">
                    Step 0{idx + 1}
                  </span>
                  {idx < steps.length - 1 && (
                    <span className="text-xs font-bold opacity-50" aria-hidden="true">
                      →
                    </span>
                  )}
                </div>
                <p className="text-sm font-bold leading-snug">{step.title}</p>
                <p className="text-xs font-mono opacity-80 mt-1 break-all">
                  {step.subtitle}
                </p>
              </div>
            </div>
          ))}
        </div>
        {caption && (
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mt-3.5 pt-3 border-t border-slate-200/80 dark:border-slate-800/80">
            {caption}
          </p>
        )}
      </section>
    );
  }

  function renderInventoryModals() {
    if (!modal) return null;
    return (
      <div
        onClick={closeModal}
        className="gsap-modal-backdrop fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="gsap-modal w-full max-w-xl max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-800 p-6"
        >
          <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              {modal === "add" && "Add New Item"}
              {modal === "bulk_add" && "Bulk Add Items"}
              {modal === "edit" && `Edit Item #${editingItemId} (PUT / PATCH)`}
              {modal === "image_upload" && "Item Image Buffer Upload"}
            </h2>
            <button
              type="button"
              onClick={closeModal}
              aria-label="Close modal"
              className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-400 font-bold flex items-center justify-center cursor-pointer"
            >
              ×
            </button>
          </div>

          {modalError && (
            <div className={errorBox}>
              <span>{modalError}</span>
              <button
                type="button"
                onClick={() => setModalError("")}
                className="text-red-500 dark:text-red-400 hover:text-red-800 font-bold cursor-pointer"
                aria-label="Dismiss error"
              >
                ×
              </button>
            </div>
          )}

          {modal === "add" && (
            <form onSubmit={handleSaveNewItem} className="space-y-4">
              <div>
                <label
                  htmlFor="name"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Item Name
                </label>
                <input
                  id="name"
                  type="text"
                  className={inputClass}
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  required
                />
              </div>

              <div>
                <label
                  htmlFor="price"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Price ($)
                </label>
                <input
                  id="price"
                  type="number"
                  step="0.01"
                  min="0"
                  className={inputClass}
                  value={itemPrice}
                  onChange={(e) => setItemPrice(e.target.value)}
                  required
                />
              </div>

              <div>
                <label
                  htmlFor="quantity"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Quantity
                </label>
                <input
                  id="quantity"
                  type="number"
                  min="0"
                  className={inputClass}
                  value={itemQuantity}
                  onChange={(e) => setItemQuantity(e.target.value)}
                  required
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  className={btnSecondary}
                  onClick={closeModal}
                >
                  Cancel
                </button>
                <button type="submit" className={btnPrimary}>
                  Save Item
                </button>
              </div>
            </form>
          )}

          {modal === "edit" && (
            <form onSubmit={handleUpdateItem} className="space-y-4">
              <div>
                <label
                  htmlFor="edit-name"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Item Name
                </label>
                <input
                  id="edit-name"
                  type="text"
                  className={inputClass}
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  required
                />
              </div>

              <div>
                <label
                  htmlFor="edit-price"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Price ($)
                </label>
                <input
                  id="edit-price"
                  type="number"
                  step="0.01"
                  min="0"
                  className={inputClass}
                  value={itemPrice}
                  onChange={(e) => setItemPrice(e.target.value)}
                  required
                />
              </div>

              <div>
                <label
                  htmlFor="edit-quantity"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Quantity
                </label>
                <input
                  id="edit-quantity"
                  type="number"
                  min="0"
                  className={inputClass}
                  value={itemQuantity}
                  onChange={(e) => setItemQuantity(e.target.value)}
                  required
                />
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2">
                Changing 1–2 fields sends a <code>PATCH</code> request; changing all 3 fields (or saving unchanged) sends a <code>PUT</code> request.
              </p>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  className={btnSecondary}
                  onClick={closeModal}
                >
                  Cancel
                </button>
                <button type="submit" className={btnPrimary}>
                  Update Item
                </button>
              </div>
            </form>
          )}

          {modal === "image_upload" && (
            <div className="space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Uploads an image file (<code>.png</code>, <code>.jpg</code>, <code>.jpeg</code>, <code>.gif</code>, <code>.webp</code>, max 2 MB) to{" "}
                <code>POST /api/upload</code>, where the Python server reads the binary <code>bytes</code> buffer and saves it to <code>uploads/</code>.
              </p>
              <form onSubmit={handleImageBufferUpload} className="space-y-3">
                <input
                  type="file"
                  accept=".png,.jpg,.jpeg,.gif,.webp,image/*"
                  className={inputClass}
                  onChange={(e) => setImageFile(e.target.files?.[0] || null)}
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    className={btnSecondary}
                    onClick={closeModal}
                  >
                    Close
                  </button>
                  <button type="submit" className={btnPrimary} disabled={isBusy}>
                    {isBusy ? "Uploading..." : "Upload Image Buffer"}
                  </button>
                </div>
              </form>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-2">
                  Uploaded Images ({uploadedImages.length})
                </h3>
                {uploadedImages.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-64 overflow-y-auto">
                    {uploadedImages.map((img) => (
                      <div
                        key={img.filename}
                        className="border border-slate-200 dark:border-slate-800 rounded-lg p-2 bg-slate-50 dark:bg-slate-800/60 text-center"
                      >
                        <img
                          src={img.url}
                          alt={img.filename}
                          className="w-full h-24 object-cover rounded mb-1.5 border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                        />
                        <p className="text-[11px] font-medium text-slate-700 dark:text-slate-300 truncate" title={img.filename}>
                          {img.filename}
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">
                          {img.size_bytes} bytes
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No images uploaded yet.
                  </p>
                )}
              </div>
            </div>
          )}

          {modal === "bulk_add" && (
            <div>
              <form
                onSubmit={handleBulkFileUpload}
                className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 rounded-lg p-4 mb-4"
              >
                <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200 mb-2">
                  Upload JSON or Excel File
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mb-1.5">
                  <strong>JSON format:</strong> array of objects with{" "}
                  <code className="bg-slate-200/70 dark:bg-slate-700/70 px-1 rounded">name</code>,{" "}
                  <code className="bg-slate-200/70 dark:bg-slate-700/70 px-1 rounded">price</code>,{" "}
                  <code className="bg-slate-200/70 dark:bg-slate-700/70 px-1 rounded">quantity</code>.
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400 mb-2">
                  <strong>
                    Excel format (<code className="bg-slate-200/70 dark:bg-slate-700/70 px-1 rounded">.xlsx</code> /{" "}
                    <code className="bg-slate-200/70 dark:bg-slate-700/70 px-1 rounded">.xls</code>):
                  </strong>{" "}
                  put these 3 columns on the first sheet:
                </p>
                <table className="w-full border-collapse bg-white dark:bg-slate-900 text-xs mb-3">
                  <thead>
                    <tr className="bg-slate-100 dark:bg-slate-800">
                      <th className="border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-left">
                        Item Name
                      </th>
                      <th className="border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-left">
                        Price
                      </th>
                      <th className="border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-left">
                        Quantity
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className="border border-slate-300 dark:border-slate-700 px-2.5 py-1.5">
                        HDMI Cable
                      </td>
                      <td className="border border-slate-300 dark:border-slate-700 px-2.5 py-1.5">
                        12.50
                      </td>
                      <td className="border border-slate-300 dark:border-slate-700 px-2.5 py-1.5">
                        25
                      </td>
                    </tr>
                    <tr>
                      <td className="border border-slate-300 dark:border-slate-700 px-2.5 py-1.5">
                        Laptop Stand
                      </td>
                      <td className="border border-slate-300 dark:border-slate-700 px-2.5 py-1.5">
                        34.99
                      </td>
                      <td className="border border-slate-300 dark:border-slate-700 px-2.5 py-1.5">
                        10
                      </td>
                    </tr>
                  </tbody>
                </table>

                <label
                  htmlFor="bulk-file"
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(true);
                  }}
                  onDragLeave={() => setIsDraggingFile(false)}
                  onDrop={handleFileDrop}
                  className={`block mb-3 p-4 border-2 border-dashed rounded-lg text-center transition cursor-pointer ${isDraggingFile
                    ? "border-blue-500 bg-blue-50 dark:bg-blue-950/50"
                    : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800/70"
                    }`}
                >
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    {uploadFile
                      ? `${uploadFile.name} (${Math.max(1, Math.round(uploadFile.size / 1024))} KB)`
                      : "Drag & drop your .json, .xlsx, or .xls file here, or click to browse"}
                  </p>
                  <input
                    id="bulk-file"
                    type="file"
                    accept=".json,.xlsx,.xls"
                    className="hidden"
                    onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                  />
                </label>

                <div className="flex flex-wrap gap-2">
                  <button type="submit" className={btnPrimary} disabled={isBusy}>
                    {isBusy ? "Uploading..." : "Upload & Import"}
                  </button>
                  <a href="/api/items/bulk-template" className={btnSecondary}>
                    Download Sample .xlsx
                  </a>
                </div>
              </form>

              <div className="text-center text-xs font-semibold text-slate-400 my-3">
                OR
              </div>

              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  One item per line:{" "}
                  <code className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                    Item Name, Price, Quantity
                  </code>
                </p>
                <button
                  type="button"
                  onClick={fillSampleBulkText}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Fill Sample Rows
                </button>
              </div>

              <form onSubmit={handleBulkAdd} className="space-y-4">
                <div>
                  <textarea
                    id="items_text"
                    rows="4"
                    className={`${inputClass} font-mono`}
                    placeholder={
                      "HDMI Cable, 12.50, 25\nLaptop Stand, 34.99, 10\nWebcam, 59.00, 6"
                    }
                    value={bulkText}
                    onChange={(e) => setBulkText(e.target.value)}
                    required
                  />
                </div>

                <div className="flex justify-end gap-2.5">
                  <button
                    type="button"
                    className={btnSecondary}
                    onClick={closeModal}
                  >
                    Cancel
                  </button>
                  <button type="submit" className={btnPrimary}>
                    Save All Items
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>
    );
  }

  function renderWorkspaceShell(title, contentNode, subtitle = "", headerRight = null) {
    const navBtnClass = (active) =>
      `w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm font-medium transition cursor-pointer ${active
        ? "bg-blue-600 text-white shadow-xs"
        : "text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
      }`;

    const subNavClass = (active) =>
      `w-full flex items-center justify-between gap-2 pl-8 pr-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${active
        ? "bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800"
        : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
      }`;

    const unreadCount = Number(notificationsData?.unread_count || 0);
    const isArchView =
      view === "monolith" || view === "microservices" || view === "cron_jobs";

    return (
      <div
        ref={appRootRef}
        className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col lg:flex-row"
      >
        {/* Persistent Sidebar Navigation */}
        <aside className="w-full lg:w-64 lg:sticky lg:top-0 lg:h-screen lg:overflow-y-auto shrink-0 bg-white dark:bg-slate-900 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 flex flex-col justify-between">
          <div className="p-4">
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {settingsData?.settings?.site_name || "Inventory Hub"}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Monolith • Microservices • Cron
                </p>
                <span className="mt-1.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                  Role: {user.role}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                className="lg:hidden px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {mobileMenuOpen ? "Close" : "Menu"}
              </button>
            </div>

            <nav
              aria-label="Sidebar navigation"
              className={`${mobileMenuOpen ? "block" : "hidden"} lg:block mt-4 space-y-1`}
            >
              {hasInventoryRole && (
                <>
                  <a
                    href="/"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToView("dashboard");
                    }}
                    className={navBtnClass(view === "dashboard")}
                  >
                    <span>Dashboard</span>
                  </a>
                  <a
                    href="/inventory"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToView("inventory");
                    }}
                    className={navBtnClass(view === "inventory")}
                  >
                    <span>Inventory</span>
                  </a>
                </>
              )}

              <a
                href="/chat"
                onClick={(e) => {
                  e.preventDefault();
                  navigateToView("group_chat", true, "");
                }}
                className={navBtnClass(view === "group_chat")}
              >
                <span>Live Chat</span>
              </a>

              {hasInventoryRole && (
                <>
                  {/* Expandable Architecture Menu */}
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setArchMenuOpen((prev) => !prev)}
                      aria-expanded={archMenuOpen}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm font-medium transition cursor-pointer ${isArchView
                          ? "bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                          : "text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
                        }`}
                    >
                      <span>Architecture</span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {archMenuOpen ? "▾" : "▸"}
                      </span>
                    </button>
                    {archMenuOpen && (
                      <div className="mt-1 space-y-1">
                        <a
                          href="/architecture/monolith"
                          onClick={(e) => {
                            e.preventDefault();
                            navigateToView("monolith");
                          }}
                          className={subNavClass(view === "monolith")}
                        >
                          <span>Monolith</span>
                        </a>
                        <a
                          href="/architecture/microservices"
                          onClick={(e) => {
                            e.preventDefault();
                            navigateToView("microservices");
                          }}
                          className={subNavClass(view === "microservices")}
                        >
                          <span>Microservices</span>
                        </a>
                        <a
                          href="/architecture/cron-jobs"
                          onClick={(e) => {
                            e.preventDefault();
                            navigateToView("cron_jobs");
                          }}
                          className={subNavClass(view === "cron_jobs")}
                        >
                          <span>Cron Jobs</span>
                        </a>
                      </div>
                    )}
                  </div>

                  <a
                    href="/notifications"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToView("notifications");
                    }}
                    className={navBtnClass(view === "notifications")}
                  >
                    <span>Notifications</span>
                    {unreadCount > 0 && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${view === "notifications"
                            ? "bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300"
                            : "bg-red-100 dark:bg-red-900/50 text-red-700 dark:text-red-300"
                          }`}
                      >
                        {unreadCount}
                      </span>
                    )}
                  </a>
                </>
              )}

              <a
                href="/settings"
                onClick={(e) => {
                  e.preventDefault();
                  navigateToView("settings");
                }}
                className={navBtnClass(view === "settings")}
              >
                <span>Settings</span>
              </a>

              {hasInventoryRole && (
                <div className="pt-4 mt-4 border-t border-slate-200 dark:border-slate-800 space-y-1">
                  <p className="px-3 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Tools
                  </p>
                  <a
                    href="/pdf-data-extractor"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToView("pdf_extractor");
                    }}
                    className={navBtnClass(view === "pdf_extractor")}
                  >
                    <span>PDF Data Extractor</span>
                  </a>
                  {isAdmin && (
                    <a
                      href="/jwt-tokens"
                      onClick={(e) => {
                        e.preventDefault();
                        navigateToView("jwt_tokens");
                      }}
                      className={navBtnClass(view === "jwt_tokens")}
                    >
                      <span>JWT Keys</span>
                    </a>
                  )}
                  <a
                    href="/api-docs"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToView("api_docs");
                    }}
                    className={navBtnClass(view === "api_docs")}
                  >
                    <span className="inline-flex items-center gap-2">
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="w-4 h-4 shrink-0"
                        aria-hidden="true"
                      >
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                        <polyline points="14 2 14 8 20 8" />
                        <path d="M9 15l2 2 4-4" />
                      </svg>
                      <span>API Docs</span>
                    </span>
                  </a>
                  <a
                    href="/api-tester"
                    className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition"
                  >
                    <span>API Tester</span>
                  </a>
                </div>
              )}
            </nav>
          </div>

          <div
            className={`${mobileMenuOpen ? "block" : "hidden"} lg:block p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 space-y-3`}
          >
            <div className="text-xs">
              <p className="text-[11px] text-slate-400 mb-0.5">Signed in as</p>
              <p className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {user.username}
                <span className={roleBadge}>{user.role}</span>
              </p>
              {user.email && (
                <p className="text-slate-500 dark:text-slate-400 truncate mt-0.5">{user.email}</p>
              )}
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Theme</span>
              {renderThemeSwitcher(true)}
            </div>
            <button onClick={handleLogout} className={`${btnLogout} w-full`}>
              Logout
            </button>
          </div>
        </aside>

        {/* Main Workspace Content */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8">
          <div className="gsap-card w-full bg-white dark:bg-slate-900 p-5 sm:p-7 rounded-2xl shadow-xs border border-slate-200 dark:border-slate-800">
            <header className="pb-5 mb-6 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-start justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  {title}
                </h1>
                {subtitle && (
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">{subtitle}</p>
                )}
              </div>
              {headerRight && (
                <div className="flex flex-wrap items-center gap-2.5">
                  {headerRight}
                </div>
              )}
            </header>

            {contentNode}
          </div>
        </main>
        {renderInventoryModals()}
      </div>
    );
  }

  // PDF Data Extractor screen
  if (view === "pdf_extractor") {
    return renderWorkspaceShell(
      "PDF Data Extractor",
      <>

        {/* Validation Rules Info */}
        <div className="mb-5 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
          <div>
            <strong className="text-slate-800 dark:text-slate-200">Validation Rules:</strong>{" "}
            <code>.pdf</code> extension • <code>application/pdf</code> MIME type • Valid <code>%PDF-</code> signature • Max size <strong>5 MB</strong>
          </div>
          {(pdfFile || pdfResult) && (
            <span className="px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-medium">
              Active: {pdfFile ? pdfFile.name : pdfResult.filename} (
              {formatFileSize(pdfFile ? pdfFile.size : pdfResult.size_bytes)})
            </span>
          )}
        </div>

        {pdfError && (
          <div className={errorBox}>
            <span>{pdfError}</span>
            <button
              type="button"
              onClick={() => setPdfError("")}
              className="text-red-500 dark:text-red-400 hover:text-red-800 font-bold cursor-pointer"
              aria-label="Dismiss PDF error"
            >
              ×
            </button>
          </div>
        )}

        {pdfWarning && (
          <div className="gsap-alert mb-4 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-sm flex items-center justify-between gap-2">
            <span>
              <strong>Warning:</strong> {pdfWarning}
            </span>
            <button
              type="button"
              onClick={() => setPdfWarning("")}
              className="text-amber-700 dark:text-amber-300 hover:text-amber-950 font-bold cursor-pointer"
              aria-label="Dismiss PDF warning"
            >
              ×
            </button>
          </div>
        )}

        {/* Uploader + Uploaded PDFs History beside each other */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 mb-6">
          <div>
            <label
              htmlFor="pdf-upload-input"
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingPdf(true);
              }}
              onDragLeave={() => setIsDraggingPdf(false)}
              onDrop={handlePdfDrop}
              className={`block p-6 border-2 border-dashed rounded-xl text-center transition cursor-pointer ${isDraggingPdf
                ? "border-blue-500 bg-blue-50 dark:bg-blue-950/50"
                : "border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/50 hover:border-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800/70"
                }`}
            >
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                {pdfFile
                  ? `${pdfFile.name} (${formatFileSize(pdfFile.size)})`
                  : "Drag & drop a PDF file here, or click to browse"}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Standard PDF up to 5 MB — previews live and extracts text, metadata &amp; key-value pairs
              </p>
              <input
                id="pdf-upload-input"
                type="file"
                accept=".pdf,application/pdf"
                className="hidden"
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  if (chosen) handlePdfSelect(chosen);
                  e.target.value = "";
                }}
              />
            </label>

            {(pdfFile || pdfResult) && (
              <div className="flex flex-wrap items-center gap-2 mt-3">
                {pdfFile && (
                  <button
                    type="button"
                    className={btnPrimary}
                    disabled={isExtractingPdf}
                    onClick={() => extractPdfData(pdfFile)}
                  >
                    {isExtractingPdf ? "Extracting..." : "Re-extract PDF Data"}
                  </button>
                )}
                <button
                  type="button"
                  className={btnSecondary}
                  onClick={clearPdfExtractor}
                >
                  Clear Selection
                </button>
              </div>
            )}
          </div>

          {/* Uploaded PDFs History */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-4 flex flex-col">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                Uploaded PDFs ({pdfHistory.length})
              </h2>
              <button
                type="button"
                onClick={loadPdfHistory}
                disabled={isLoadingPdfHistory}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer disabled:opacity-50"
              >
                {isLoadingPdfHistory ? "Refreshing..." : "Refresh"}
              </button>
            </div>
            <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
              {isLoadingPdfHistory && pdfHistory.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                  Loading uploaded PDFs...
                </p>
              ) : pdfHistory.length > 0 ? (
                pdfHistory.map((row) => {
                  const isSelected = selectedHistoryPdfId === row.id;
                  return (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => handleSelectPdfHistory(row)}
                      className={`w-full text-left p-2.5 rounded-lg border transition cursor-pointer flex items-center justify-between gap-3 ${isSelected
                        ? "bg-blue-50 dark:bg-blue-950/50 border-blue-400 text-blue-950 dark:text-blue-200 shadow-xs"
                        : "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-blue-300 hover:bg-slate-50 dark:hover:bg-slate-800/70"
                        }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {row.filename}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {formatFileSize(row.size_bytes)} • {row.uploaded_at}
                        </p>
                      </div>
                      <span className="shrink-0 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800">
                        {row.page_count}p
                      </span>
                    </button>
                  );
                })
              ) : (
                <p className="text-xs text-slate-400 py-6 text-center">
                  No PDFs uploaded yet. Upload a PDF to save it to history.
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Live Preview + Extracted Text/Data Side by Side */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Live Preview */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-4 flex flex-col">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                Live PDF Preview
              </h2>
              {pdfPreviewUrl && (
                <a
                  href={pdfPreviewUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Open in New Tab ↗
                </a>
              )}
            </div>
            {pdfPreviewUrl ? (
              <iframe
                src={pdfPreviewUrl}
                title="Live PDF Preview"
                className="w-full h-[520px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
              />
            ) : (
              <div className="flex-1 min-h-[360px] rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center p-6 text-center text-sm text-slate-400">
                Upload a valid PDF file (≤ 5 MB) to see its live preview here.
              </div>
            )}
          </div>

          {/* Extracted Text & Structured Data */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-4 flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                Extracted Text &amp; Data
              </h2>
              {pdfResult && (
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    className="px-2.5 py-1 rounded-md text-xs font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    onClick={() => handleCopyToken(pdfResult.full_text || "", "pdf-text")}
                  >
                    {copiedKey === "pdf-text" ? "Copied" : "Copy Text"}
                  </button>
                  <button
                    type="button"
                    className="px-2.5 py-1 rounded-md text-xs font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    onClick={() =>
                      downloadExtractedFile(
                        pdfResult.full_text || "",
                        `${pdfResult.filename.replace(/\.pdf$/i, "")}_extracted.txt`,
                        "text/plain;charset=utf-8"
                      )
                    }
                  >
                    Download .txt
                  </button>
                  <button
                    type="button"
                    className="px-2.5 py-1 rounded-md text-xs font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    onClick={() =>
                      downloadExtractedFile(
                        JSON.stringify(pdfResult, null, 2),
                        `${pdfResult.filename.replace(/\.pdf$/i, "")}_data.json`,
                        "application/json;charset=utf-8"
                      )
                    }
                  >
                    Download .json
                  </button>
                </div>
              )}
            </div>

            {isExtractingPdf ? (
              <div className="flex-1 min-h-[360px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col items-center justify-center text-sm text-slate-500 dark:text-slate-400">
                <div className="w-6 h-6 mb-2 rounded-full border-2 border-slate-200 dark:border-slate-800 border-t-blue-600 animate-spin" />
                Extracting PDF text and structured data...
              </div>
            ) : pdfResult ? (
              <div className="space-y-3 flex-1 flex flex-col">
                {/* Metrics */}
                <div className="grid grid-cols-4 gap-2">
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5 text-center">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Pages</p>
                    <p className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {pdfResult.page_count}
                    </p>
                  </div>
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5 text-center">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Words</p>
                    <p className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {pdfResult.word_count}
                    </p>
                  </div>
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5 text-center">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Chars</p>
                    <p className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {pdfResult.char_count}
                    </p>
                  </div>
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5 text-center">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Size</p>
                    <p className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {formatFileSize(pdfResult.size_bytes)}
                    </p>
                  </div>
                </div>

                {/* Output Sub-tabs */}
                <div className="flex gap-1.5">
                  {[
                    { id: "text", label: "Full Text" },
                    { id: "pages", label: `By Page (${pdfResult.pages?.length || 0})` },
                    {
                      id: "data",
                      label: `Structured Data (${pdfResult.key_values?.length || 0})`,
                    },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPdfTab(tab.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition ${pdfTab === tab.id
                        ? "bg-slate-800 text-white"
                        : "bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                        }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {pdfTab === "text" && (
                  <pre className="flex-1 min-h-[380px] max-h-[420px] p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap overflow-y-auto">
                    {pdfResult.full_text || "(No selectable text found in this PDF.)"}
                  </pre>
                )}

                {pdfTab === "pages" && (
                  <div className="space-y-2.5 max-h-[420px] overflow-y-auto">
                    {(pdfResult.pages || []).map((pg) => (
                      <div
                        key={pg.page}
                        className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                      >
                        <div className="flex justify-between text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                          <span>Page {pg.page}</span>
                          <span>
                            {pg.line_count} lines • {pg.char_count} chars
                          </span>
                        </div>
                        <pre className="text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                          {pg.text || "(Empty page or scanned image without embedded text)"}
                        </pre>
                      </div>
                    ))}
                  </div>
                )}

                {pdfTab === "data" && (
                  <div className="space-y-3 max-h-[420px] overflow-y-auto">
                    <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-2">
                        PDF Metadata
                      </h3>
                      {Object.keys(pdfResult.metadata || {}).length > 0 ? (
                        <dl className="grid grid-cols-1 gap-1.5 text-xs">
                          {Object.entries(pdfResult.metadata).map(([k, v]) => (
                            <div key={k} className="flex gap-2">
                              <dt className="font-semibold text-slate-700 dark:text-slate-300 capitalize w-24 shrink-0">
                                {k}:
                              </dt>
                              <dd className="text-slate-800 dark:text-slate-200 break-words">{v}</dd>
                            </div>
                          ))}
                        </dl>
                      ) : (
                        <p className="text-xs text-slate-400">No document metadata present.</p>
                      )}
                    </div>

                    <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-2">
                        Extracted Key-Value Fields
                      </h3>
                      {(pdfResult.key_values || []).length > 0 ? (
                        <table className="w-full text-xs border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500 dark:text-slate-400">
                              <th className="py-1.5 pr-2">Page</th>
                              <th className="py-1.5 pr-2">Field</th>
                              <th className="py-1.5">Value</th>
                            </tr>
                          </thead>
                          <tbody>
                            {pdfResult.key_values.map((kv, idx) => (
                              <tr key={`${kv.page}-${kv.key}-${idx}`} className="border-b border-slate-100 dark:border-slate-800/80">
                                <td className="py-1.5 pr-2 font-mono text-slate-400">
                                  p.{kv.page}
                                </td>
                                <td className="py-1.5 pr-2 font-semibold text-slate-700 dark:text-slate-300">
                                  {kv.key}
                                </td>
                                <td className="py-1.5 text-slate-800 dark:text-slate-200">{kv.value}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      ) : (
                        <p className="text-xs text-slate-400">
                          No <code>Key: Value</code> lines detected in the extracted text.
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex-1 min-h-[360px] rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center p-6 text-center text-sm text-slate-400">
                Extracted text, page breakdown, metadata, and structured fields will appear here.
              </div>
            )}
          </div>
        </div>
      </>
    );
  }

  // Authenticated Room-Based Live Group Chat (/chat and /chat/<room_code>)
  if (view === "group_chat") {
    const authUserId = String(user.user_id ?? user.id ?? user.username);
    const activeTypers = Object.entries(typingUsers)
      .filter(([cid]) => cid !== authUserId)
      .map(([, info]) => info?.name)
      .filter(Boolean);
    const typingLabel =
      activeTypers.length === 1
        ? `${activeTypers[0]} is typing...`
        : activeTypers.length > 1
          ? `${activeTypers.join(", ")} are typing...`
          : "";

    const statusPillMap = {
      connected: "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800",
      connecting: "bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800",
      reconnecting: "bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800",
      disconnected: "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-800",
    };

    const inviteLink =
      activeRoomCode && typeof window !== "undefined"
        ? `${window.location.origin}/chat/${encodeURIComponent(activeRoomCode)}`
        : "";

    return renderWorkspaceShell(
      "Live Group Chat",
      <>

        {chatError && (
          <div className={errorBox}>
            <span>{chatError}</span>
            <button
              type="button"
              onClick={() => setChatError("")}
              className="text-red-500 dark:text-red-400 hover:text-red-800 font-bold cursor-pointer"
              aria-label="Dismiss chat error"
            >
              ×
            </button>
          </div>
        )}

        {!activeRoomCode ? (
          /* Step 1: Authenticated Room Lobby (/chat) */
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Create Room Card */}
              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60">
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Create a Room</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
                  Create a Public room (listed in the lobby) or a Private PIN-protected room. Rooms stay open while active and auto-close after 10 minutes empty.
                </p>
                <form onSubmit={handleCreateRoom} className="space-y-3">
                  <div>
                    <label
                      htmlFor="new-room-name"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Room Name
                    </label>
                    <input
                      id="new-room-name"
                      type="text"
                      maxLength={80}
                      placeholder="e.g. Design Critique"
                      className={inputClass}
                      value={newRoomName}
                      onChange={(e) => setNewRoomName(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Room Visibility
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setNewRoomIsPrivate(false);
                          setNewRoomPassword("");
                        }}
                        className={`px-3 py-2 rounded-lg text-xs font-semibold border transition cursor-pointer ${!newRoomIsPrivate
                            ? "bg-blue-600 text-white border-blue-600"
                            : "bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          }`}
                      >
                        Public Room
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewRoomIsPrivate(true)}
                        className={`px-3 py-2 rounded-lg text-xs font-semibold border transition cursor-pointer ${newRoomIsPrivate
                            ? "bg-amber-600 text-white border-amber-600"
                            : "bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          }`}
                      >
                        Private (PIN/Lock)
                      </button>
                    </div>
                  </div>
                  {newRoomIsPrivate && (
                    <div>
                      <label
                        htmlFor="new-room-password"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Room PIN / Password
                      </label>
                      <input
                        id="new-room-password"
                        type="password"
                        maxLength={64}
                        placeholder="Enter a secret PIN or password"
                        className={inputClass}
                        value={newRoomPassword}
                        onChange={(e) => setNewRoomPassword(e.target.value)}
                        required
                      />
                    </div>
                  )}
                  <div>
                    <label
                      htmlFor="new-room-code"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Custom Room Code (Optional)
                    </label>
                    <input
                      id="new-room-code"
                      type="text"
                      maxLength={32}
                      placeholder="Auto-generated e.g. ROOM-4829"
                      className={`${inputClass} uppercase font-mono`}
                      value={newRoomCode}
                      onChange={(e) => setNewRoomCode(e.target.value.toUpperCase())}
                    />
                  </div>
                  <button type="submit" className={btnPrimary}>
                    Create & Join Room
                  </button>
                </form>
              </div>

              {/* Join by Room Code Card */}
              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex flex-col justify-between">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Join by Room Code</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
                    Private rooms are hidden from the public directory—join them here using the room code and PIN/password.
                  </p>
                  <form onSubmit={handleJoinRoomSubmit} className="space-y-3">
                    <div>
                      <label
                        htmlFor="join-room-code"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Room Code
                      </label>
                      <input
                        id="join-room-code"
                        type="text"
                        maxLength={32}
                        placeholder="e.g. ROOM-4829"
                        className={`${inputClass} uppercase font-mono`}
                        value={joinRoomCodeInput}
                        onChange={(e) => setJoinRoomCodeInput(e.target.value.toUpperCase())}
                        required
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="join-room-password"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                      >
                        PIN / Password (If Private)
                      </label>
                      <input
                        id="join-room-password"
                        type="password"
                        maxLength={64}
                        placeholder="Leave blank for public rooms"
                        className={inputClass}
                        value={joinRoomPasswordInput}
                        onChange={(e) => setJoinRoomPasswordInput(e.target.value)}
                      />
                    </div>
                    <button type="submit" className={btnAccent}>
                      Join Room
                    </button>
                  </form>
                </div>
              </div>
            </div>

            {/* Live Public Rooms List */}
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    Live Public Rooms ({publicRooms.length})
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Click any room to join immediately. Active participant counts update live.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={loadPublicRooms}
                  disabled={isLoadingRooms}
                  className={btnSecondary}
                >
                  {isLoadingRooms ? "Refreshing..." : "Refresh Rooms"}
                </button>
              </div>

              {isLoadingRooms && publicRooms.length === 0 ? (
                <p className="text-sm text-slate-400 py-6 text-center">
                  Loading public rooms...
                </p>
              ) : publicRooms.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {publicRooms.map((room) => (
                    <div
                      key={room.room_code}
                      className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex flex-col justify-between gap-3"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 break-words">
                            {room.room_name}
                          </h3>
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 shrink-0">
                            {room.active_users || 0} online
                          </span>
                        </div>
                        <p className="text-xs font-mono text-slate-600 dark:text-slate-400 mt-1">
                          Code: <strong>{room.room_code}</strong>
                        </p>
                        <p className="text-[11px] text-slate-400 mt-1">
                          Created by {room.created_by || "Guest"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => enterChatRoom(room.room_code, room)}
                        className={`${btnPrimary} w-full`}
                      >
                        Join Room
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-slate-400 py-8 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                  No public rooms yet. Create one above to get started!
                </p>
              )}
            </div>
          </div>
        ) : (
          /* Step 3: Active Room Chat (/chat/<room_code>) */
          <div className="space-y-4">
            {/* Room Header Bar */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                    {activeRoomInfo?.room_name || activeRoomCode}
                  </h2>
                  <span className="px-2.5 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-mono text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {activeRoomCode}
                  </span>
                  {activeRoomInfo && (
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${activeRoomInfo.is_private
                          ? "bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800"
                          : "bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800"
                        }`}
                    >
                      {activeRoomInfo.is_private ? "Private Room (Locked)" : "Public Room"}
                    </span>
                  )}
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium capitalize ${statusPillMap[chatStatus] || statusPillMap.disconnected
                      }`}
                  >
                    {chatStatus}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {activeRoomInfo
                    ? `Created by ${activeRoomInfo.created_by} • Auto-closes if empty for 10 minutes`
                    : "Room messages are isolated to this room and saved in PostgreSQL"}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopyRoomText(activeRoomCode, "code")}
                  className={btnSecondary}
                >
                  {copiedRoomAction === "code" ? "Code Copied!" : "Copy Room Code"}
                </button>
                <button
                  type="button"
                  onClick={() => handleCopyRoomText(inviteLink, "link")}
                  className={btnSecondary}
                >
                  {copiedRoomAction === "link" ? "Link Copied!" : "Copy Invite Link"}
                </button>
                <button
                  type="button"
                  onClick={() => leaveChatRoom()}
                  className={btnDelete}
                >
                  Leave Room
                </button>
              </div>
            </div>

            {needsRoomPassword ? (
              <div className="max-w-md mx-auto my-6 p-6 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/40 space-y-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    Private Room PIN Required
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                    Enter the PIN or password for{" "}
                    <strong>{activeRoomInfo?.room_name || activeRoomCode}</strong> to view messages and connect.
                  </p>
                </div>
                <form onSubmit={handleUnlockPrivateRoom} className="space-y-3">
                  <input
                    type="password"
                    maxLength={64}
                    placeholder="Enter room PIN / password"
                    className={inputClass}
                    value={unlockPasswordInput}
                    onChange={(e) => setUnlockPasswordInput(e.target.value)}
                    required
                  />
                  <div className="flex items-center gap-2">
                    <button type="submit" className={btnPrimary}>
                      Unlock & Join Room
                    </button>
                    <button
                      type="button"
                      onClick={() => leaveChatRoom()}
                      className={btnSecondary}
                    >
                      Back to Lobby
                    </button>
                  </div>
                </form>
              </div>
            ) : !activeRoomInfo && !isLoadingChat && chatError ? (
              <div className="p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-center space-y-3">
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  This room could not be opened. Return to the public room lobby to create or join another room.
                </p>
                <button type="button" onClick={() => leaveChatRoom()} className={btnPrimary}>
                  Back to Room Lobby
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
                {/* Participants in This Room Sidebar */}
                <aside className="lg:col-span-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                      Participants ({roomParticipants.filter((m) => m.status !== "offline").length} online)
                    </h3>
                  </div>

                  <div className="space-y-2 max-h-[420px] overflow-y-auto">
                    {roomParticipants.length > 0 ? (
                      roomParticipants.map((member, idx) => {
                        const isMe = member.client_id
                          ? member.client_id === authUserId
                          : member.sender_name === user.username;
                        const isOnline = member.status !== "offline";
                        return (
                          <div
                            key={member.client_id || `${member.sender_name}-${idx}`}
                            className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs ${!isOnline
                                ? "bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400"
                                : isMe
                                  ? "bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 text-blue-950 dark:text-blue-200"
                                  : "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200"
                              }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${isOnline ? "bg-emerald-500" : "bg-slate-400"
                                  }`}
                              />
                              <span className="font-semibold truncate">
                                {member.sender_name}
                                {isMe ? " (You)" : ""}
                              </span>
                            </div>
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded border shrink-0 font-medium ${isOnline
                                  ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
                                  : "bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700"
                                }`}
                            >
                              {isOnline ? "Online" : "Offline"}
                            </span>
                          </div>
                        );
                      })
                    ) : (
                      <p className="text-xs text-slate-400 py-4 text-center">
                        {chatStatus === "connected"
                          ? "Only you are in this room."
                          : "Connecting to room..."}
                      </p>
                    )}
                  </div>
                </aside>

                {/* Room Message Feed + Composer */}
                <section className="lg:col-span-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-4 flex flex-col">
                  <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-200 dark:border-slate-800">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                        Room Messages
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Real-time WebSocket stream isolated to {activeRoomCode}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => loadRoomDetailsAndMessages(activeRoomCode)}
                      disabled={isLoadingChat}
                      className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer disabled:opacity-50"
                    >
                      {isLoadingChat ? "Loading..." : "Refresh History"}
                    </button>
                  </div>

                  <div className="h-[420px] overflow-y-auto space-y-3 pr-1">
                    {isLoadingChat && chatMessages.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-sm text-slate-400">
                        Loading room messages...
                      </div>
                    ) : chatMessages.length > 0 ? (
                      chatMessages.map((msg) => {
                        if (msg.isSystem) {
                          return (
                            <div key={msg.id} className="flex justify-center py-1">
                              <span className="px-3 py-1 rounded-full bg-slate-200/80 dark:bg-slate-700/80 text-slate-600 dark:text-slate-400 text-[11px] font-medium">
                                {msg.message_text}
                              </span>
                            </div>
                          );
                        }
                        const isMine = msg.sender_id
                          ? msg.sender_id === authUserId
                          : msg.sender_name === user.username;
                        return (
                          <div
                            key={msg.id}
                            className={`flex flex-col ${isMine ? "items-end" : "items-start"}`}
                          >
                            <div className="flex items-center gap-2 mb-1 px-1">
                              <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                                {isMine ? `${msg.sender_name || user.username} (You)` : msg.sender_name}
                              </span>
                              <span className="text-[10px] text-slate-400 font-mono">
                                {msg.created_at}
                              </span>
                            </div>
                            <div
                              className={`max-w-[80%] rounded-xl px-3.5 py-2.5 text-sm shadow-xs break-words whitespace-pre-wrap ${isMine
                                  ? "bg-blue-600 text-white rounded-br-xs"
                                  : "bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 rounded-bl-xs"
                                }`}
                            >
                              {msg.message_text}
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <div className="h-full flex items-center justify-center text-sm text-slate-400">
                        No messages in this room yet. Say hello!
                      </div>
                    )}
                    <div ref={chatEndRef} />
                  </div>

                  {/* Typing Indicator */}
                  <div className="min-h-6 pt-2 text-xs text-slate-500 dark:text-slate-400 italic">
                    {typingLabel}
                  </div>

                  {/* Message Composer */}
                  <form onSubmit={handleSendChatMessage} className="mt-1 flex gap-2">
                    <input
                      type="text"
                      maxLength={1000}
                      placeholder={
                        chatStatus === "connected"
                          ? `Message ${activeRoomInfo?.room_name || activeRoomCode}...`
                          : "Waiting for WebSocket connection..."
                      }
                      className={inputClass}
                      value={chatInput}
                      onChange={(e) => handleChatInputChange(e.target.value)}
                    />
                    <button
                      type="submit"
                      className={btnPrimary}
                      disabled={!chatInput.trim() || chatStatus !== "connected"}
                    >
                      Send
                    </button>
                  </form>
                </section>
              </div>
            )}
          </div>
        )}
      </>
    );
  }

  // JWT Keys & Tokens Inspector (Admin only)
  if (view === "jwt_tokens" && jwtData) {
    const statusBadgeMap = {
      Active: "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800",
      Expired: "bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800",
      "Logged Out": "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-800",
    };

    return renderWorkspaceShell(
      "JWT Keys & Tokens",
      <>

        <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 rounded-xl p-4 mb-6">
          <div className="flex items-center justify-between gap-2 mb-2">
            <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              Current Session JWT
            </h2>
            <button
              type="button"
              onClick={() => handleCopyToken(jwtData.raw_token, "current")}
              className={btnSecondary}
            >
              {copiedKey === "current" ? "Copied" : "Copy Token"}
            </button>
          </div>
          <p className="text-xs break-all mb-3 text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
            <code>{jwtData.raw_token}</code>
          </p>
          <div className="flex flex-wrap gap-8">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5">
                Header
              </h3>
              <ul className="list-disc pl-5 text-xs space-y-0.5 text-slate-700 dark:text-slate-300">
                {Object.entries(jwtData.header || {}).map(([k, v]) => (
                  <li key={k}>
                    <code className="text-slate-900 dark:text-slate-100 font-medium">{k}</code>:{" "}
                    {String(v)}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5">
                Payload
              </h3>
              <ul className="list-disc pl-5 text-xs space-y-0.5 text-slate-700 dark:text-slate-300">
                {Object.entries(jwtData.payload || {}).map(([k, v]) => (
                  <li key={k}>
                    <code className="text-slate-900 dark:text-slate-100 font-medium">{k}</code>:{" "}
                    {String(v)}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200 mb-3">
          Issued JWT Tokens
        </h2>
        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                <th className="p-3">ID</th>
                <th className="p-3">Username</th>
                <th className="p-3">Role</th>
                <th className="p-3">JWT Token</th>
                <th className="p-3">Issued At</th>
                <th className="p-3">Expires At</th>
                <th className="p-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {jwtData.tokens.length > 0 ? (
                jwtData.tokens.map((row) => (
                  <tr
                    key={row.id}
                    className="border-b border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70"
                  >
                    <td className="p-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                      #{row.id}
                    </td>
                    <td className="p-3 font-medium text-slate-900 dark:text-slate-100">
                      {row.username}
                    </td>
                    <td className="p-3 text-slate-700 dark:text-slate-300">{row.role}</td>
                    <td className="p-3 max-w-xs break-all text-xs text-slate-600 dark:text-slate-400">
                      <code>{row.token}</code>
                      <button
                        type="button"
                        onClick={() => handleCopyToken(row.token, `row-${row.id}`)}
                        className="ml-2 text-blue-600 dark:text-blue-400 hover:underline font-medium cursor-pointer"
                      >
                        {copiedKey === `row-${row.id}` ? "Copied" : "Copy"}
                      </button>
                    </td>
                    <td className="p-3 whitespace-nowrap text-xs font-mono text-slate-600 dark:text-slate-400">
                      {row.issued_at}
                    </td>
                    <td className="p-3 whitespace-nowrap text-xs font-mono text-slate-600 dark:text-slate-400">
                      {row.expires_at}
                    </td>
                    <td className="p-3">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-medium ${statusBadgeMap[row.status] ||
                          "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                          }`}
                      >
                        {row.status}
                      </span>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan="7" className="p-6 text-center text-slate-500 dark:text-slate-400">
                    No JWT tokens issued yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </>
    );
  }

  // Architecture -> Monolith View (/architecture/monolith)
  if (view === "monolith") {
    const refreshMonolith = () => {
      loadMonolithOverview();
      loadItems(search, 1);
    };

    return renderWorkspaceShell(
      "Monolithic Architecture",
      <>
        {renderDiagramFlow(
          [
            { title: "Frontend (React + Vite)", subtitle: "localhost:5173", tone: "blue" },
            { title: "Main Backend", subtitle: "app.py (:5000)", tone: "default" },
            { title: "Inventory Modules", subtitle: "Auth, CRUD, Bulk, PDF, Chat", tone: "emerald" },
            { title: "Database", subtitle: "PostgreSQL (inventory)", tone: "default" },
          ],
          "In a Monolith, UI requests enter one backend process (app.py) that hosts Authentication, Inventory CRUD, Bulk Import, PDF Extraction, and Live Chat together over a single PostgreSQL database."
        )}

        {error && (
          <div className={errorBox}>
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError("")}
              className="text-red-500 dark:text-red-400 hover:text-red-800 font-bold cursor-pointer"
              aria-label="Dismiss error"
            >
              ×
            </button>
          </div>
        )}
        {message && (
          <div className={infoBox}>
            <span>{message}</span>
            <button
              type="button"
              onClick={() => setMessage("")}
              className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-900 font-bold cursor-pointer"
              aria-label="Dismiss message"
            >
              ×
            </button>
          </div>
        )}

        {isLoadingMonolith && !monolithData ? (
          renderArchLoadingState("Loading monolith architecture telemetry...")
        ) : monolithError && !monolithData ? (
          renderArchErrorState(
            "Could not load Monolith telemetry",
            monolithError,
            refreshMonolith
          )
        ) : monolithData ? (
          <div className="space-y-6">
            {/* System Status & Relevant Metrics */}
            <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Application Health</p>
                  {renderStatusBadge(
                    monolithData.health?.status || "unknown",
                    monolithData.health?.status === "healthy" ? "Healthy" : "Degraded"
                  )}
                </div>
                <p className="text-xl font-bold text-slate-900 dark:text-slate-100 mt-2">
                  {monolithData.health?.database_connected ? "Connected" : "Disconnected"}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Single-process HTTP + WebSocket runtime
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Server Uptime</p>
                <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-2">
                  {monolithData.health?.uptime_seconds ?? 0}s
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Active process since startup (:5000)
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Database Engine</p>
                <p className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-2">
                  {monolithData.health?.database || "PostgreSQL"}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {(monolithData.database?.tables || []).length} tracked schema tables
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Low-Stock Threshold</p>
                <p className="text-2xl font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-2">
                  &lt; {monolithData.health?.low_stock_threshold ?? 10}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Shared threshold across Inventory &amp; Cron
                </p>
              </div>
            </section>

            {/* Modules + Database Tables & Endpoints */}
            <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
              <div className="xl:col-span-6 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/50 flex flex-col">
                <div className="flex items-center justify-between gap-2 mb-4">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Monolith Modules
                  </h2>
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {(monolithData.modules || []).length} modules
                  </span>
                </div>
                {(monolithData.modules || []).length > 0 ? (
                  <div className="space-y-3">
                    {monolithData.modules.map((mod) => (
                      <div
                        key={mod.name}
                        className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{mod.name}</p>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            In-Process
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mt-1">
                          {mod.description}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-2">
                          {mod.location}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
                    No module metadata returned.
                  </p>
                )}
              </div>

              <div className="xl:col-span-6 space-y-6">
                <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/50">
                  <div className="flex items-center justify-between gap-2 mb-4">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      PostgreSQL Tables (Live Row Counts)
                    </h2>
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      {monolithData.database?.engine || "PostgreSQL"}
                    </span>
                  </div>
                  {(monolithData.database?.tables || []).length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {monolithData.database.tables.map((tbl) => (
                        <div
                          key={tbl.name}
                          className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                        >
                          <code className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {tbl.name}
                          </code>
                          <span className="text-sm font-bold text-blue-700 dark:text-blue-300 tabular-nums">
                            {tbl.rows}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                      No table telemetry available.
                    </p>
                  )}
                </div>

                <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/50">
                  <div className="flex items-center justify-between gap-2 mb-4">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Monolith API Endpoints
                    </h2>
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {(monolithData.endpoints || []).length} route groups
                    </span>
                  </div>
                  {(monolithData.endpoints || []).length > 0 ? (
                    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-[11px] font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                            <th className="px-3.5 py-2.5">Methods</th>
                            <th className="px-3.5 py-2.5">Path</th>
                            <th className="px-3.5 py-2.5">Access</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                          {monolithData.endpoints.map((ep) => (
                            <tr key={ep.path} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/70">
                              <td className="px-3.5 py-2.5 font-mono font-bold text-blue-700 dark:text-blue-300 whitespace-nowrap">
                                {ep.method}
                              </td>
                              <td className="px-3.5 py-2.5 font-mono text-slate-800 dark:text-slate-200">
                                {ep.path}
                              </td>
                              <td className="px-3.5 py-2.5 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {ep.auth}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                      No endpoints listed.
                    </p>
                  )}
                </div>
              </div>
            </section>

            {/* Connected Live Product Management Interface using existing /api/items */}
            <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Connected Product Management (Live Inventory API)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Reads and updates directly from PostgreSQL via <code>/api/items</code> (no duplicate data).
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {canAdd && (
                    <button
                      type="button"
                      onClick={openAddForm}
                      className="inline-flex items-center justify-center px-3.5 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 transition cursor-pointer"
                    >
                      + Add Item
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => navigateToView("inventory")}
                    className="inline-flex items-center justify-center px-3.5 py-2 rounded-lg text-xs font-semibold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition cursor-pointer"
                  >
                    Open Full Inventory
                  </button>
                </div>
              </div>

              {items.length > 0 ? (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                        <th className="px-4 py-3">ID</th>
                        <th className="px-4 py-3">Product</th>
                        <th className="px-4 py-3">Price</th>
                        <th className="px-4 py-3">Quantity</th>
                        {isAdmin && <th className="px-4 py-3 text-right">Quick Controls</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {items.map((item) => {
                        const threshold = monolithData.health?.low_stock_threshold ?? 10;
                        const isLow = Number(item.quantity) < threshold;
                        return (
                          <tr key={item.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/70 transition-colors">
                            <td className="px-4 py-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                              #{item.id}
                            </td>
                            <td className="px-4 py-3 font-semibold text-slate-900 dark:text-slate-100">
                              {item.name}
                            </td>
                            <td className="px-4 py-3 font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                              ${Number(item.price).toFixed(2)}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border tabular-nums ${isLow
                                    ? "bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800"
                                    : "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
                                  }`}
                              >
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${isLow ? "bg-amber-500" : "bg-emerald-500"
                                    }`}
                                  aria-hidden="true"
                                />
                                {item.quantity}
                              </span>
                            </td>
                            {isAdmin && (
                              <td className="px-4 py-3">
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleQuickQuantityStep(item, -1)}
                                    className="h-8 min-w-[40px] px-2.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition cursor-pointer"
                                  >
                                    -1
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleQuickQuantityStep(item, 1)}
                                    className="h-8 min-w-[40px] px-2.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition cursor-pointer"
                                  >
                                    +1
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openEditForm(item)}
                                    className="h-8 min-w-[64px] px-3 rounded-lg text-xs font-semibold bg-slate-800 text-white hover:bg-slate-900 transition cursor-pointer"
                                  >
                                    Edit
                                  </button>
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="py-8 text-center rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40">
                  <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
                    No inventory items found.
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Add a product above or open the full Inventory page to import stock.
                  </p>
                </div>
              )}
            </section>
          </div>
        ) : (
          renderArchErrorState(
            "No Monolith data returned",
            "Unable to retrieve monolith overview from /api/architecture/monolith.",
            refreshMonolith
          )
        )}
      </>,
      "Single-application architecture combining Auth, Inventory CRUD, PDF Extractor, Live Chat, and PostgreSQL",
      <>
        {monolithData &&
          renderStatusBadge(
            monolithData.health?.status || "unknown",
            `Monolith ${monolithData.health?.status === "healthy" ? "Healthy" : "Degraded"}`
          )}
        <button
          type="button"
          onClick={refreshMonolith}
          disabled={isLoadingMonolith}
          className={btnSecondary}
        >
          {isLoadingMonolith ? "Refreshing..." : "Refresh Overview"}
        </button>
      </>
    );
  }

  // Architecture -> Microservices View (/architecture/microservices)
  if (view === "microservices") {
    const primarySvc = (microservicesData?.services || [])[0] || null;
    const recentRequests = microservicesData?.recent_requests || [];

    return renderWorkspaceShell(
      "Microservices Architecture",
      <>
        {renderDiagramFlow(
          [
            { title: "Frontend / Main Backend", subtitle: "app.py (:5000)", tone: "default" },
            { title: "REST + JSON", subtitle: "X-Internal-Service-Key", tone: "blue" },
            { title: "Notification API", subtitle: "FastAPI (:8001)", tone: "emerald" },
            { title: "Notification Database", subtitle: "SQLite (notifications.db)", tone: "default" },
          ],
          "The Notification Microservice runs as an independent Python + FastAPI process on port 8001 with its own SQLite database. The main backend and Cron Worker communicate with it strictly via REST/JSON."
        )}

        {error && (
          <div className={errorBox}>
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError("")}
              className="text-red-500 dark:text-red-400 hover:text-red-800 font-bold cursor-pointer"
              aria-label="Dismiss error"
            >
              ×
            </button>
          </div>
        )}
        {message && (
          <div className={infoBox}>
            <span>{message}</span>
            <button
              type="button"
              onClick={() => setMessage("")}
              className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-900 font-bold cursor-pointer"
              aria-label="Dismiss message"
            >
              ×
            </button>
          </div>
        )}

        {isLoadingMicroservices && !microservicesData ? (
          renderArchLoadingState("Connecting to Notification Microservice (:8001)...")
        ) : microservicesError && !microservicesData ? (
          renderArchErrorState(
            "Could not reach Microservices Gateway",
            microservicesError,
            loadMicroservicesOverview
          )
        ) : microservicesData ? (
          <div className="space-y-6">
            {microservicesData.error && (
              <div className={errorBox}>
                <span>
                  <strong>Service Communication Error:</strong> {microservicesData.error}
                </span>
              </div>
            )}

            {/* System Status & Relevant Metrics */}
            <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Service Status</p>
                  {renderStatusBadge(
                    primarySvc?.status || "offline",
                    primarySvc?.status === "online" ? "Online" : "Offline"
                  )}
                </div>
                <p className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-2">
                  {primarySvc?.name || "Notification Microservice"}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {primarySvc?.framework || "Python + FastAPI"} • :{primarySvc?.port ?? 8001}
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Stored Alerts</p>
                <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-2">
                  {primarySvc?.health?.total_alerts ?? 0}
                </p>
                <p className="text-xs text-amber-700 dark:text-amber-300 font-medium mt-1">
                  {primarySvc?.health?.unread_alerts ?? 0} unread in SQLite
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">REST Communication</p>
                <p className="text-2xl font-bold text-blue-700 dark:text-blue-300 tabular-nums mt-2">
                  {primarySvc?.communication?.latency_ms ?? 0} ms
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  HTTP {primarySvc?.communication?.health_status_code ?? "—"} •{" "}
                  {primarySvc?.health?.total_requests ?? 0} logged calls
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Service Uptime</p>
                <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-2">
                  {primarySvc?.health?.uptime_seconds ?? 0}s
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono truncate">
                  {primarySvc?.database || "sqlite (notifications.db)"}
                </p>
              </div>
            </section>

            {/* Registered Services & Controls */}
            <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/50">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Registered Microservice Instances &amp; Controls
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Isolated FastAPI process communicating via authenticated JSON REST requests.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={handleTestMicroserviceNotify}
                      disabled={isTestingMicroservice}
                      className="inline-flex items-center justify-center px-3.5 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 transition disabled:opacity-50 cursor-pointer"
                    >
                      {isTestingMicroservice ? "Sending..." : "Send Test Alert (POST /notify)"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => navigateToView("notifications")}
                    className="inline-flex items-center justify-center px-3.5 py-2 rounded-lg text-xs font-semibold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition cursor-pointer"
                  >
                    Open Notifications Feed
                  </button>
                </div>
              </div>

              {(microservicesData.services || []).length > 0 ? (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                        <th className="px-4 py-3">Service</th>
                        <th className="px-4 py-3">Runtime &amp; Database</th>
                        <th className="px-4 py-3">Port</th>
                        <th className="px-4 py-3">REST Latency</th>
                        <th className="px-4 py-3">Health</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {microservicesData.services.map((svc) => (
                        <tr key={svc.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/70">
                          <td className="px-4 py-3.5">
                            <p className="font-semibold text-slate-900 dark:text-slate-100">{svc.name}</p>
                            <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5">{svc.id}</p>
                          </td>
                          <td className="px-4 py-3.5 text-xs text-slate-700 dark:text-slate-300">
                            <p className="font-medium">{svc.framework}</p>
                            <p className="font-mono text-slate-500 dark:text-slate-400 mt-0.5">{svc.database}</p>
                          </td>
                          <td className="px-4 py-3.5 font-mono text-xs text-slate-700 dark:text-slate-300">
                            :{svc.port}
                          </td>
                          <td className="px-4 py-3.5 font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                            {svc.communication?.latency_ms ?? 0} ms (HTTP{" "}
                            {svc.communication?.health_status_code ?? "—"})
                          </td>
                          <td className="px-4 py-3.5">
                            {renderStatusBadge(
                              svc.status,
                              svc.status === "online" ? "Online" : "Offline"
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
                  No microservices registered.
                </p>
              )}
            </section>

            {/* Endpoints + Recent Service Requests */}
            <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
              <div className="xl:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/50">
                <div className="flex items-center justify-between gap-2 mb-4">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Microservice API Endpoints
                  </h2>
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400">FastAPI :8001</span>
                </div>
                {(primarySvc?.endpoints || []).length > 0 ? (
                  <div className="space-y-2.5">
                    {primarySvc.endpoints.map((ep) => (
                      <div
                        key={`${ep.method}-${ep.path}`}
                        className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                      >
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-mono text-[11px] font-bold">
                            {ep.method}
                          </span>
                          <code className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {ep.path}
                          </code>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mt-1.5">
                          {ep.description}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
                    No microservice endpoints reported.
                  </p>
                )}
              </div>

              <div className="xl:col-span-7 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/50">
                <div className="flex items-center justify-between gap-2 mb-4">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Recent Service Requests
                  </h2>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Showing latest {recentRequests.length} event(s)
                  </span>
                </div>
                {recentRequests.length > 0 ? (
                  <div className="overflow-x-auto max-h-[380px] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                    <table className="w-full text-xs border-collapse">
                      <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-[11px] font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                        <tr>
                          <th className="px-3.5 py-2.5">Request</th>
                          <th className="px-3.5 py-2.5">Status</th>
                          <th className="px-3.5 py-2.5">Source &amp; Detail</th>
                          <th className="px-3.5 py-2.5 whitespace-nowrap">Timestamp</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {recentRequests.map((req) => (
                          <tr key={req.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/70">
                            <td className="px-3.5 py-2.5 font-mono font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                              {req.method} {req.path}
                            </td>
                            <td className="px-3.5 py-2.5 whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded-full font-mono text-[11px] font-semibold border ${Number(req.status_code) < 400
                                    ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
                                    : "bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800"
                                  }`}
                              >
                                {req.status_code}
                              </span>
                            </td>
                            <td className="px-3.5 py-2.5 text-slate-700 dark:text-slate-300">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">{req.source}:</span>{" "}
                              {req.detail}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                              {req.created_at}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="py-10 text-center rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                    <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
                      No service requests logged yet.
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Send a test alert or let the Cron Worker poll inventory to generate activity.
                    </p>
                  </div>
                )}
              </div>
            </section>
          </div>
        ) : (
          renderArchErrorState(
            "No Microservices data returned",
            "Unable to query /api/architecture/microservices.",
            loadMicroservicesOverview
          )
        )}
      </>,
      "Independent FastAPI Notification Microservice (:8001) with isolated SQLite persistence",
      <>
        {primarySvc &&
          renderStatusBadge(
            primarySvc.status,
            primarySvc.status === "online" ? "Service Online (:8001)" : "Service Offline"
          )}
        <button
          type="button"
          onClick={loadMicroservicesOverview}
          disabled={isLoadingMicroservices}
          className={btnSecondary}
        >
          {isLoadingMicroservices ? "Refreshing..." : "Refresh Service Status"}
        </button>
      </>
    );
  }

  // Architecture -> Cron Jobs View (/architecture/cron-jobs)
  if (view === "cron_jobs") {
    const cronJobs = cronData?.jobs || [];
    const enabledJobsCount = cronJobs.filter((j) => j.enabled).length;
    const executionLogs = cronData?.execution_logs || [];
    const latestReport = cronData?.latest_report || null;

    return renderWorkspaceShell(
      "Scheduled Cron Jobs (APScheduler)",
      <>
        {renderDiagramFlow(
          [
            { title: "Scheduler", subtitle: "APScheduler (:8002)", tone: "blue" },
            { title: "Inventory API", subtitle: "/api/internal/inventory-snapshot", tone: "default" },
            { title: "Low-Stock Detection", subtitle: "quantity < threshold", tone: "amber" },
            { title: "Notification API", subtitle: "FastAPI /notify (:8001)", tone: "emerald" },
          ],
          "The independent APScheduler worker wakes on schedule, polls the main backend's internal inventory endpoint, generates reports/health checks, and forwards low-stock alerts to the Notification Microservice."
        )}

        {error && (
          <div className={errorBox}>
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError("")}
              className="text-red-500 dark:text-red-400 hover:text-red-800 font-bold cursor-pointer"
              aria-label="Dismiss error"
            >
              ×
            </button>
          </div>
        )}
        {message && (
          <div className={infoBox}>
            <span>{message}</span>
            <button
              type="button"
              onClick={() => setMessage("")}
              className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-900 font-bold cursor-pointer"
              aria-label="Dismiss message"
            >
              ×
            </button>
          </div>
        )}

        {isLoadingCron && !cronData ? (
          renderArchLoadingState("Loading APScheduler jobs & execution telemetry...")
        ) : cronError && !cronData ? (
          renderArchErrorState(
            "Could not reach APScheduler Cron Worker",
            cronError,
            loadCronJobsOverview
          )
        ) : cronData ? (
          <div className="space-y-6">
            {cronData.communication?.error && (
              <div className={errorBox}>
                <span>
                  <strong>Cron Worker Communication Error:</strong>{" "}
                  {cronData.communication.error}
                </span>
              </div>
            )}

            {/* System Status & Relevant Metrics */}
            <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Worker &amp; Scheduler</p>
                  {renderStatusBadge(
                    cronData.worker_online && cronData.scheduler_running
                      ? "online"
                      : cronData.worker_online
                        ? "degraded"
                        : "offline",
                    cronData.worker_online
                      ? cronData.scheduler_running
                        ? "Running"
                        : "Idle"
                      : "Offline"
                  )}
                </div>
                <p className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-2">
                  APScheduler (:8002)
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                  Latency: {cronData.communication?.latency_ms ?? 0} ms • HTTP{" "}
                  {cronData.communication?.jobs_status_code ?? "—"}
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Scheduled Jobs</p>
                <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-2">
                  {enabledJobsCount} / {cronJobs.length}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Active automated worker schedules
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Execution Runs</p>
                <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-300 tabular-nums mt-2">
                  {cronData.stats?.total_success ?? 0} passed
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                  <span
                    className={
                      (cronData.stats?.total_failed ?? 0) > 0
                        ? "text-red-600 dark:text-red-400 font-semibold"
                        : "text-slate-500 dark:text-slate-400"
                    }
                  >
                    {cronData.stats?.total_failed ?? 0} failed
                  </span>{" "}
                  recorded in history
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Latest Daily Report</p>
                <p className="text-2xl font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-2">
                  {latestReport ? `${latestReport.low_stock_count} flagged` : "Pending"}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
                  {latestReport
                    ? `${latestReport.total_items} products • ${latestReport.report_date}`
                    : "Trigger daily_inventory_report to generate"}
                </p>
              </div>
            </section>

            {/* Scheduled Cron Jobs Table */}
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-5 py-4 bg-slate-50/70 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Scheduled Cron Jobs
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Manage job execution intervals, monitor schedules, and run tasks on demand.
                  </p>
                </div>
                {!isAdmin && (
                  <span className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs font-medium text-amber-800 dark:text-amber-300">
                    Read-only view (Admin required for controls)
                  </span>
                )}
              </div>

              {cronJobs.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-50/50 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                        <th className="px-4 py-3">Job Details</th>
                        <th className="px-4 py-3">Interval</th>
                        <th className="px-4 py-3">Last Execution</th>
                        <th className="px-4 py-3">Next Scheduled</th>
                        <th className="px-4 py-3">Status</th>
                        {isAdmin && <th className="px-4 py-3 text-right">Controls</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {cronJobs.map((job) => {
                        const isTogglingThis =
                          cronBusyAction?.jobId === job.id &&
                          cronBusyAction?.action === "toggle";
                        const isRunningThis =
                          cronBusyAction?.jobId === job.id &&
                          cronBusyAction?.action === "run";
                        const rowBusy = isTogglingThis || isRunningThis;

                        return (
                          <tr key={job.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/80 transition-colors">
                            <td className="px-4 py-4 align-top max-w-md">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="font-semibold text-slate-900 dark:text-slate-100">{job.name}</p>
                                <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-mono text-slate-600 dark:text-slate-400">
                                  {job.id}
                                </code>
                              </div>
                              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mt-1">
                                {job.description}
                              </p>
                            </td>
                            <td className="px-4 py-4 align-top whitespace-nowrap">
                              <span className="inline-block px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-700 dark:text-slate-300">
                                {job.interval}
                              </span>
                            </td>
                            <td className="px-4 py-4 align-top text-xs font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap tabular-nums">
                              {job.last_run || (
                                <span className="text-slate-400 italic font-sans">Not run yet</span>
                              )}
                            </td>
                            <td className="px-4 py-4 align-top text-xs font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap tabular-nums">
                              {job.enabled ? (
                                job.next_run || "Pending"
                              ) : (
                                <span className="text-amber-700 dark:text-amber-300 font-semibold font-sans">Paused</span>
                              )}
                            </td>
                            <td className="px-4 py-4 align-top">
                              {renderStatusBadge(
                                job.status,
                                String(job.status || "idle").charAt(0).toUpperCase() +
                                String(job.status || "idle").slice(1)
                              )}
                            </td>
                            {isAdmin && (
                              <td className="px-4 py-4 align-top whitespace-nowrap">
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    disabled={rowBusy}
                                    onClick={() => handleToggleCronJob(job.id)}
                                    className={`inline-flex items-center justify-center h-8 min-w-[92px] px-3 rounded-lg text-xs font-semibold border transition cursor-pointer disabled:opacity-50 ${job.enabled
                                        ? "bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700 hover:bg-amber-100 dark:hover:bg-amber-900/70"
                                        : "bg-blue-600 text-white border-blue-600 hover:bg-blue-700"
                                      }`}
                                  >
                                    {isTogglingThis
                                      ? "Updating..."
                                      : job.enabled
                                        ? "Disable"
                                        : "Enable"}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={rowBusy}
                                    onClick={() => handleRunCronJobNow(job.id)}
                                    className="inline-flex items-center justify-center h-8 min-w-[92px] px-3 rounded-lg text-xs font-semibold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition cursor-pointer disabled:opacity-50"
                                  >
                                    {isRunningThis ? "Running..." : "Run Now"}
                                  </button>
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="py-10 text-center">
                  <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
                    No scheduled jobs registered in APScheduler.
                  </p>
                </div>
              )}
            </section>

            {/* Daily Inventory Report + Execution History */}
            <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
              {/* Latest Daily Inventory Report */}
              <div className="xl:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/50 flex flex-col">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Daily Inventory Report
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Automated valuation &amp; stock threshold snapshot
                    </p>
                  </div>
                  {latestReport && (
                    <span className="px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                      {latestReport.generated_at}
                    </span>
                  )}
                </div>

                {latestReport ? (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                        <p className="text-xs text-slate-500 dark:text-slate-400">Total Products</p>
                        <p className="text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
                          {latestReport.total_items}
                        </p>
                      </div>
                      <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                        <p className="text-xs text-slate-500 dark:text-slate-400">Total Units</p>
                        <p className="text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
                          {latestReport.total_units}
                        </p>
                      </div>
                      <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                        <p className="text-xs text-slate-500 dark:text-slate-400">Total Valuation</p>
                        <p className="text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
                          ${Number(latestReport.total_value || 0).toFixed(2)}
                        </p>
                      </div>
                      <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                        <p className="text-xs text-slate-500 dark:text-slate-400">Low-Stock Items</p>
                        <p className="text-xl font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-1">
                          {latestReport.low_stock_count}
                        </p>
                      </div>
                    </div>

                    {(latestReport.low_stock_items || []).length > 0 ? (
                      <div className="rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 overflow-hidden">
                        <div className="px-3.5 py-2.5 bg-amber-50/80 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-800 flex items-center justify-between">
                          <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                            Flagged Low-Stock Products (&lt; {latestReport.threshold})
                          </p>
                          <span className="text-[11px] font-bold text-amber-800 dark:text-amber-300 tabular-nums">
                            {latestReport.low_stock_items.length} item(s)
                          </span>
                        </div>
                        <div className="divide-y divide-amber-100 dark:divide-amber-900/50 max-h-56 overflow-y-auto">
                          {latestReport.low_stock_items.map((item) => (
                            <div
                              key={item.id}
                              className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                {item.name}
                              </span>
                              <span className="px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 font-semibold text-amber-800 dark:text-amber-300 tabular-nums shrink-0">
                                {item.quantity} left
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300 font-medium">
                        All inventory items are currently above threshold ({latestReport.threshold}).
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center py-10 px-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-center">
                    <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
                      No daily inventory report generated yet.
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Click <strong>Run Now</strong> on Daily Inventory Report above to generate one immediately.
                    </p>
                  </div>
                )}
              </div>

              {/* Execution History Logs */}
              <div className="xl:col-span-7 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/50 flex flex-col">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Execution History
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Recent scheduled and manual APScheduler runs
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-semibold tabular-nums">
                      {cronData.stats?.total_success ?? 0} Success
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800 font-semibold tabular-nums">
                      {cronData.stats?.total_failed ?? 0} Failed
                    </span>
                  </div>
                </div>

                {executionLogs.length > 0 ? (
                  <div className="overflow-x-auto max-h-[380px] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                    <table className="w-full text-xs border-collapse">
                      <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-[11px] font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                        <tr>
                          <th className="px-3.5 py-2.5">Job</th>
                          <th className="px-3.5 py-2.5">Status</th>
                          <th className="px-3.5 py-2.5">Summary</th>
                          <th className="px-3.5 py-2.5 whitespace-nowrap">Executed At</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {executionLogs.map((log) => (
                          <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/70">
                            <td className="px-3.5 py-3 align-top font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {log.job_name}
                            </td>
                            <td className="px-3.5 py-3 align-top whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                {renderStatusBadge(log.status, log.status)}
                                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                  {log.duration_ms}ms
                                </span>
                              </div>
                            </td>
                            <td className="px-3.5 py-3 align-top text-slate-700 dark:text-slate-300 leading-relaxed">
                              <p>{log.summary}</p>
                              {log.error_message && (
                                <p className="text-red-600 dark:text-red-400 font-mono text-[11px] mt-1 bg-red-50 dark:bg-red-950/50 px-2 py-1 rounded border border-red-200 dark:border-red-800">
                                  {log.error_message}
                                </p>
                              )}
                            </td>
                            <td className="px-3.5 py-3 align-top font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                              {log.executed_at}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center py-10 px-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-center">
                    <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
                      No executions recorded yet.
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Execution logs will appear here automatically every minute or when you click Run Now.
                    </p>
                  </div>
                )}
              </div>
            </section>
          </div>
        ) : (
          renderArchErrorState(
            "No Cron Worker telemetry returned",
            "Unable to query /api/architecture/cron-jobs.",
            loadCronJobsOverview
          )
        )}
      </>,
      "Independent APScheduler worker (:8002) monitoring low stock, daily reports, and job executions",
      <>
        {cronData &&
          renderStatusBadge(
            cronData.worker_online ? "online" : "offline",
            cronData.worker_online ? "Worker Online (:8002)" : "Worker Offline"
          )}
        <button
          type="button"
          onClick={loadCronJobsOverview}
          disabled={isLoadingCron}
          className={btnSecondary}
        >
          {isLoadingCron ? "Refreshing..." : "Refresh Cron Status"}
        </button>
      </>
    );
  }

  // Notifications Page (/notifications)
  if (view === "notifications") {
    return renderWorkspaceShell(
      "Notifications",
      <>
        {error && (
          <div className={errorBox}>
            <span>{error}</span>
          </div>
        )}
        {message && (
          <div className={infoBox}>
            <span>{message}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setNotificationsUnreadOnly(false);
                loadNotificationsList(false);
              }}
              className={!notificationsUnreadOnly ? btnPrimary : btnSecondary}
            >
              All Alerts ({notificationsData.total ?? notificationsData.alerts?.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => {
                setNotificationsUnreadOnly(true);
                loadNotificationsList(true);
              }}
              className={notificationsUnreadOnly ? btnPrimary : btnSecondary}
            >
              Unread ({notificationsData.unread_count || 0})
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleMarkAllNotificationsRead}
              disabled={!notificationsData.unread_count}
              className={btnSecondary}
            >
              Mark All Read
            </button>
            <button
              type="button"
              onClick={() => loadNotificationsList(notificationsUnreadOnly)}
              disabled={isLoadingNotifications}
              className={btnSecondary}
            >
              {isLoadingNotifications ? "Refreshing..." : "Refresh"}
            </button>
          </div>
        </div>

        {!notificationsData.service_online && notificationsData.error && (
          <div className={errorBox}>
            <span>
              <strong>Notification Microservice Offline:</strong> {notificationsData.error}
            </span>
          </div>
        )}

        {(notificationsData.alerts || []).length > 0 ? (
          <div className="space-y-2.5">
            {notificationsData.alerts.map((alert) => (
              <div
                key={alert.id}
                className={`p-4 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${alert.is_read
                    ? "bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400"
                    : "bg-amber-50/60 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-slate-900 dark:text-slate-100"
                  }`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${alert.severity === "critical"
                          ? "bg-red-100 dark:bg-red-900/50 text-red-700 dark:text-red-300"
                          : alert.severity === "info"
                            ? "bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300"
                            : "bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300"
                        }`}
                    >
                      {alert.severity}
                    </span>
                    <strong className="text-sm">{alert.item_name}</strong>
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      qty: {alert.quantity} (threshold &lt; {alert.threshold})
                    </span>
                  </div>
                  <p className="text-xs">{alert.message}</p>
                  <p className="text-[11px] font-mono text-slate-400">
                    Source: {alert.source} • {alert.created_at}
                  </p>
                </div>
                {!alert.is_read ? (
                  <button
                    type="button"
                    onClick={() => handleMarkNotificationRead(alert.id)}
                    className={btnSecondary}
                  >
                    Mark Read
                  </button>
                ) : (
                  <span className="text-xs font-medium text-slate-400">Read</span>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="p-10 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-center text-sm text-slate-500 dark:text-slate-400">
            No low-stock notifications recorded yet. Add or edit an item with quantity below 10 and run the Low-Stock Monitor!
          </div>
        )}
      </>,
      "Alerts delivered from the independent FastAPI Notification Microservice"
    );
  }

  // Settings Page (/settings)
  if (view === "settings") {
    return renderWorkspaceShell(
      "Settings",
      <>
        {error && (
          <div className={errorBox}>
            <span>{error}</span>
          </div>
        )}
        {message && (
          <div className={infoBox}>
            <span>{message}</span>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form
            onSubmit={handleSaveSettings}
            className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 space-y-4"
          >
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Monitoring & Application Settings
            </h2>
            <div>
              <label
                htmlFor="settings-site-name"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Workspace Name
              </label>
              <input
                id="settings-site-name"
                type="text"
                className={inputClass}
                value={settingsSiteName}
                onChange={(e) => setSettingsSiteName(e.target.value)}
                disabled={!isAdmin}
              />
            </div>
            <div>
              <label
                htmlFor="settings-threshold"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Low-Stock Alert Threshold
              </label>
              <input
                id="settings-threshold"
                type="number"
                min="1"
                max="1000"
                className={inputClass}
                value={settingsThreshold}
                onChange={(e) => setSettingsThreshold(e.target.value)}
                disabled={!isAdmin}
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Products with quantity below this threshold trigger alerts in Cron Jobs.
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={settingsAutoAlerts}
                onChange={(e) => setSettingsAutoAlerts(e.target.checked)}
                disabled={!isAdmin}
                className="w-4 h-4 accent-blue-600"
              />
              Enable automatic low-stock alert forwarding
            </label>
            {isAdmin ? (
              <button type="submit" disabled={isSavingSettings} className={btnPrimary}>
                {isSavingSettings ? "Saving..." : "Save Settings"}
              </button>
            ) : (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                Only Administrators can modify system settings.
              </p>
            )}
          </form>

          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 space-y-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Account & Environment Integration
            </h2>
            {settingsData ? (
              <dl className="space-y-2 text-xs">
                <div className="flex justify-between p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <dt className="font-semibold text-slate-600 dark:text-slate-400">Signed In User</dt>
                  <dd className="text-slate-900 dark:text-slate-100 font-semibold">
                    {settingsData.account?.username} ({settingsData.account?.role})
                  </dd>
                </div>
                <div className="flex justify-between p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <dt className="font-semibold text-slate-600 dark:text-slate-400">JWT Expiration</dt>
                  <dd className="font-mono text-slate-800 dark:text-slate-200">
                    {settingsData.environment?.jwt_expiration_minutes} minutes
                  </dd>
                </div>
                <div className="flex justify-between p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <dt className="font-semibold text-slate-600 dark:text-slate-400">Notification Service</dt>
                  <dd className="font-mono text-slate-800 dark:text-slate-200">
                    {settingsData.environment?.notification_service_url}
                  </dd>
                </div>
                <div className="flex justify-between p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <dt className="font-semibold text-slate-600 dark:text-slate-400">Cron Worker Service</dt>
                  <dd className="font-mono text-slate-800 dark:text-slate-200">
                    {settingsData.environment?.cron_service_url}
                  </dd>
                </div>
                <div className="flex justify-between p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <dt className="font-semibold text-slate-600 dark:text-slate-400">Internal Auth</dt>
                  <dd className="text-slate-700 dark:text-slate-300">
                    {settingsData.environment?.internal_auth}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="text-xs text-slate-400">Loading configuration...</p>
            )}
          </div>
        </div>

        <div className="mt-6 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Appearance &amp; Theme Preference
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Active mode: <strong>{isDarkTheme ? "Dark" : "Light"}</strong>{" "}
              ({themePreference === "system" ? "follows system preference" : `locked to ${themePreference}`}). Saved per browser preference.
            </p>
          </div>
          {renderThemeSwitcher(false)}
        </div>
      </>,
      "Manage system thresholds, theme preferences, account info, and microservice endpoints"
    );
  }

  // API Documentation Viewer (/api-docs)
  if (view === "api_docs") {
    const activeService =
      API_DOCS_SERVICES.find((svc) => svc.id === selectedDocsServiceId) ||
      API_DOCS_SERVICES[0];
    const activeHealth = apiDocsHealth[activeService.id] || {
      online: false,
      error: "Service status unknown.",
    };

    return renderWorkspaceShell(
      "API Documentation",
      <>
        {/* Service Selector Toolbar */}
        <section className="p-4 sm:p-5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 mb-5">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="flex-1 min-w-0">
              <label
                htmlFor="api-docs-service-select"
                className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5"
              >
                Select Backend Service
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <select
                  id="api-docs-service-select"
                  value={activeService.id}
                  onChange={(e) => {
                    setSelectedDocsServiceId(e.target.value);
                    setIsIframeLoading(true);
                    loadApiDocsHealth();
                  }}
                  className="w-full sm:w-72 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
                >
                  {API_DOCS_SERVICES.map((svc) => (
                    <option key={svc.id} value={svc.id}>
                      {svc.name} ({svc.port})
                    </option>
                  ))}
                </select>

                <code className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-700 dark:text-slate-300 break-all">
                  {activeService.docsUrl}
                </code>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">
                {activeService.subtitle}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setIsIframeLoading(true);
                  loadApiDocsHealth();
                }}
                disabled={isCheckingApiDocs}
                className={btnSecondary}
              >
                {isCheckingApiDocs ? "Checking..." : "Refresh Status"}
              </button>
              <a
                href={activeService.docsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={`${btnPrimary} inline-flex items-center gap-1.5`}
              >
                <span>Open in New Tab</span>
                <span aria-hidden="true">↗</span>
              </a>
            </div>
          </div>
        </section>

        {/* Swagger UI Container or Service Unavailable Error */}
        {!activeHealth.online ? (
          <div className="p-6 rounded-xl border border-red-200 dark:border-red-800 bg-red-50/80 dark:bg-red-950/50 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-red-900 dark:text-red-200">
                {activeService.name} ({activeService.docsUrl}) is currently unavailable
              </h2>
              {renderStatusBadge("offline", "Offline")}
            </div>
            <p className="text-xs text-red-800 dark:text-red-300 leading-relaxed">
              Unable to load Swagger UI because the backend service did not respond to health checks:{" "}
              <code className="px-1.5 py-0.5 rounded bg-white/80 dark:bg-slate-900/70">
                {activeHealth.error}
              </code>
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={loadApiDocsHealth}
                disabled={isCheckingApiDocs}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-white dark:bg-slate-900 text-red-700 dark:text-red-300 border border-red-300 dark:border-red-700 hover:bg-red-50 dark:hover:bg-red-950/70 transition cursor-pointer"
              >
                {isCheckingApiDocs ? "Retrying..." : "Retry Connection"}
              </button>
              <a
                href={activeService.docsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={btnSecondary}
              >
                Try Direct Link ↗
              </a>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="px-4 py-2.5 rounded-xl bg-blue-50/80 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs text-blue-900 dark:text-blue-200 flex flex-wrap items-center justify-between gap-2">
              <span>
                <strong>Tip:</strong> Embedded Swagger UI executes live requests against{" "}
                <code>{activeService.docsUrl}</code>. Use <strong>Authorize</strong> or{" "}
                <code>POST /api/login</code> (Monolith) / <code>X-Internal-Service-Key</code>{" "}
                (Microservices) for protected endpoints.
              </span>
              {isIframeLoading && (
                <span className="font-medium text-blue-700 dark:text-blue-300">
                  Loading Swagger UI...
                </span>
              )}
            </div>

            <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white">
              <iframe
                key={activeService.docsUrl}
                src={activeService.docsUrl}
                title={`${activeService.name} Swagger UI`}
                onLoad={() => setIsIframeLoading(false)}
                className="w-full h-[760px] border-0 bg-white"
              />
            </div>
          </div>
        )}
      </>,
      "Interactive OpenAPI & Swagger UI documentation across Main Monolith, Notification Service, and Cron Worker",
      renderStatusBadge(
        activeHealth.online ? "online" : "offline",
        `${activeService.name}: ${activeHealth.online ? "Online" : "Offline"}`
      )
    );
  }

  // Overview Dashboard screen (/)
  if (view === "dashboard") {
    const summary = dashboardSummary;
    return renderWorkspaceShell(
      "System Dashboard",
      <>
        <div className="flex items-center justify-between gap-2 mb-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Unified overview across Monolith Inventory, Live Chat, Notification Microservice, and APScheduler Cron Jobs.
          </p>
          <button
            type="button"
            onClick={loadDashboardSummary}
            disabled={isLoadingDashboard}
            className={btnSecondary}
          >
            {isLoadingDashboard ? "Refreshing..." : "Refresh Overview"}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <div className="gsap-stat p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Inventory Items</p>
            <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">
              {summary?.inventory?.total_items ?? totalItems}
            </p>
            <p className="text-xs text-amber-700 dark:text-amber-300 mt-1">
              {summary?.inventory?.low_stock_count ?? 0} low stock (&lt;{" "}
              {summary?.settings?.low_stock_threshold ?? 10})
            </p>
          </div>
          <div className="gsap-stat p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Live Chat Rooms</p>
            <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">
              {summary?.chat?.open_public_rooms ?? 0}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {summary?.chat?.active_ws_rooms ?? 0} active WebSocket room(s)
            </p>
          </div>
          <div className="gsap-stat p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Notification Service</p>
            <p
              className={`text-2xl font-bold mt-1 capitalize ${summary?.notification_service?.online ? "text-emerald-700 dark:text-emerald-300" : "text-red-600 dark:text-red-400"
                }`}
            >
              {summary?.notification_service?.status ?? "Checking"}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {summary?.notification_service?.unread_alerts ?? 0} unread alert(s)
            </p>
          </div>
          <div className="gsap-stat p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Cron Worker</p>
            <p
              className={`text-2xl font-bold mt-1 capitalize ${summary?.cron_worker?.online ? "text-emerald-700 dark:text-emerald-300" : "text-red-600 dark:text-red-400"
                }`}
            >
              {summary?.cron_worker?.status ?? "Checking"}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {summary?.cron_worker?.enabled_jobs ?? 0}/{summary?.cron_worker?.total_jobs ?? 3}{" "}
              jobs active
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex flex-col justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">1. Monolith Architecture</h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                Inspect how Auth, Inventory CRUD, PDF Extractor, Live Chat, and PostgreSQL operate inside one main application.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigateToView("monolith")}
              className={btnPrimary}
            >
              Open Monolith
            </button>
          </div>

          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex flex-col justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">2. Microservices Architecture</h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                Monitor the independent FastAPI Notification Microservice (:8001), health checks, and REST request logs.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigateToView("microservices")}
              className={btnPrimary}
            >
              Open Microservices
            </button>
          </div>

          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex flex-col justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">3. APScheduler Cron Jobs</h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                Inspect 1-minute low-stock scans, daily inventory valuation reports, execution logs, and Admin job controls.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigateToView("cron_jobs")}
              className={btnPrimary}
            >
              Open Cron Jobs
            </button>
          </div>
        </div>
      </>,
      "Architecture & Operations Control Center"
    );
  }

  // Dashboard metrics computed from current page & total
  const pageUnits = items.reduce((sum, item) => sum + Number(item.quantity), 0);
  const pageValue = items.reduce(
    (sum, item) => sum + Number(item.price) * Number(item.quantity),
    0
  );
  const lowStockCount = items.filter((item) => Number(item.quantity) < 10).length;

  // Inventory screen (/inventory)
  return renderWorkspaceShell(
    "Inventory Management",
    <>

      {/* Summary Stat Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
        <div className="gsap-stat p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Items</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">{totalItems}</p>
        </div>
        <div className="gsap-stat p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Units on Page</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">{pageUnits}</p>
        </div>
        <div className="gsap-stat p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Page Value</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">
            ${pageValue.toFixed(2)}
          </p>
        </div>
        <div className="gsap-stat p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Low Stock (&lt; 10)
          </p>
          <p className="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1">
            {lowStockCount}
          </p>
        </div>
      </div>

      {error && (
        <div className={errorBox}>
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError("")}
            className="text-red-500 dark:text-red-400 hover:text-red-800 font-bold cursor-pointer"
            aria-label="Dismiss error"
          >
            ×
          </button>
        </div>
      )}
      {message && (
        <div className={infoBox}>
          <span>{message}</span>
          <button
            type="button"
            onClick={() => setMessage("")}
            className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-900 font-bold cursor-pointer"
            aria-label="Dismiss message"
          >
            ×
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <form onSubmit={handleSearch} className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <select
            aria-label="Query filter parameter"
            className="px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={searchField}
            onChange={(e) => setSearchField(e.target.value)}
          >
            <option value="search">All (?search=)</option>
            <option value="name">Name (?name=)</option>
            <option value="id">ID (?id=)</option>
            <option value="price">Price (?price=)</option>
            <option value="quantity">Qty (?quantity=)</option>
          </select>
          <input
            type="text"
            placeholder={
              searchField === "name"
                ? "Filter by name (e.g. Mouse)..."
                : searchField === "id"
                  ? "Filter by exact ID (e.g. 1)..."
                  : searchField === "price"
                    ? "Filter by price (e.g. 25.99)..."
                    : searchField === "quantity"
                      ? "Filter by quantity (e.g. 15)..."
                      : "Search name or ID (e.g. 1, 3 or Mouse, Hub)..."
            }
            className="px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 bg-white dark:bg-slate-900 w-64 max-w-full focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button type="submit" className={btnSecondary}>
            Search
          </button>
          {search && (
            <button
              type="button"
              className="px-2 py-1 text-sm text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              onClick={handleClearSearch}
            >
              Clear
            </button>
          )}
        </form>

        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600 dark:text-slate-400">
          <label htmlFor="accept-format">Accept:</label>
          <select
            id="accept-format"
            className="px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={responseFormat}
            onChange={(e) => handleFormatChange(e.target.value)}
          >
            <option value="application/json">JSON</option>
            <option value="application/xml">XML</option>
          </select>
          <label htmlFor="sort-by">Sort:</label>
          <select
            id="sort-by"
            className="px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={sortBy}
            onChange={(e) => handleSortChange(e.target.value, sortDir)}
          >
            <option value="id">Item ID</option>
            <option value="name">Item Name</option>
            <option value="price">Price</option>
            <option value="quantity">Quantity</option>
          </select>
          <select
            aria-label="Sort direction"
            className="px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={sortDir}
            onChange={(e) => handleSortChange(sortBy, e.target.value)}
          >
            <option value="asc">Ascending</option>
            <option value="desc">Descending</option>
          </select>
        </div>

        {canAdd && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              className={btnPrimary}
              onClick={openAddForm}
            >
              + Add Item
            </button>
            <button
              type="button"
              className={btnAccent}
              onClick={openBulkAddModal}
            >
              + Bulk Add
            </button>
            <button
              type="button"
              className={btnSecondary}
              onClick={openImageUploadModal}
            >
              + Image
            </button>
          </div>
        )}
      </div>

      {isAdmin && (
        <div className="flex flex-wrap items-center gap-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 rounded-lg p-3 mb-4">
          <span className="text-sm font-medium text-slate-700 dark:text-slate-300 mr-1">
            Bulk Actions ({selectedIds.length} selected):
          </span>
          <button
            type="button"
            className={btnSecondary}
            onClick={toggleSelectAllPages}
            disabled={totalItems === 0}
          >
            {allAcrossPagesSelected
              ? "Unselect All"
              : `Select All (${totalItems})`}
          </button>
          {selectedIds.length > 0 && (
            <>
              <input
                type="number"
                min="0"
                placeholder="New quantity"
                className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg w-32 text-xs text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={bulkQuantity}
                onChange={(e) => setBulkQuantity(e.target.value)}
              />
              <button
                type="button"
                className={btnEdit}
                disabled={isBusy}
                onClick={() => handleBulkAction("update_quantity")}
              >
                Update Selected Qty
              </button>
              <button
                type="button"
                className={btnDelete}
                disabled={isBusy}
                onClick={() => handleBulkAction("delete")}
              >
                {isBusy ? "Working..." : "Delete Selected"}
              </button>
            </>
          )}
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              {isAdmin && (
                <th className="p-3 w-12 text-center">
                  <input
                    type="checkbox"
                    className="accent-blue-600 cursor-pointer"
                    checked={allOnPageSelected}
                    onChange={toggleSelectPage}
                    disabled={items.length === 0}
                    title="Select all items on this page"
                    aria-label="Select all items on this page"
                  />
                </th>
              )}
              <th
                className="p-3 cursor-pointer select-none hover:bg-slate-100 dark:hover:bg-slate-800"
                onClick={() => handleHeaderSort("id")}
              >
                Item ID{sortIndicator("id")}
              </th>
              <th
                className="p-3 cursor-pointer select-none hover:bg-slate-100 dark:hover:bg-slate-800"
                onClick={() => handleHeaderSort("name")}
              >
                Item Name{sortIndicator("name")}
              </th>
              <th
                className="p-3 cursor-pointer select-none hover:bg-slate-100 dark:hover:bg-slate-800"
                onClick={() => handleHeaderSort("price")}
              >
                Price{sortIndicator("price")}
              </th>
              <th
                className="p-3 cursor-pointer select-none hover:bg-slate-100 dark:hover:bg-slate-800"
                onClick={() => handleHeaderSort("quantity")}
              >
                Quantity{sortIndicator("quantity")}
              </th>
              <th className="p-3">Action</th>
            </tr>
          </thead>
          <tbody>
            {isLoadingItems ? (
              <tr>
                <td
                  colSpan={isAdmin ? 6 : 5}
                  className="p-8 text-center text-slate-500 dark:text-slate-400"
                >
                  Loading inventory...
                </td>
              </tr>
            ) : items.length > 0 ? (
              items.map((item) => {
                const qty = Number(item.quantity);
                const stockBadge =
                  qty === 0
                    ? "bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800"
                    : qty < 10
                      ? "bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800"
                      : "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800";
                const stockLabel =
                  qty === 0 ? "Out" : qty < 10 ? "Low" : "In Stock";

                return (
                  <tr
                    key={item.id}
                    className={`gsap-row border-b border-slate-200 dark:border-slate-800 transition-colors ${selectedIds.includes(item.id)
                      ? "bg-blue-50/60 dark:bg-blue-950/40"
                      : "hover:bg-slate-50 dark:hover:bg-slate-800/70"
                      }`}
                  >
                    {isAdmin && (
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          className="accent-blue-600 cursor-pointer"
                          checked={selectedIds.includes(item.id)}
                          onChange={() => toggleSelectId(item.id)}
                        />
                      </td>
                    )}
                    <td className="p-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                      #{item.id}
                    </td>
                    <td className="p-3 font-medium text-slate-900 dark:text-slate-100">
                      {item.name}
                    </td>
                    <td className="p-3 font-mono text-slate-700 dark:text-slate-300">
                      ${Number(item.price).toFixed(2)}
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => handleQuickQuantityStep(item, -1)}
                            disabled={qty === 0}
                            title="Decrease quantity by 1"
                            className="w-6 h-6 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold text-xs disabled:opacity-40 cursor-pointer"
                          >
                            -
                          </button>
                        )}
                        <span className="min-w-[2.5ch] text-center font-medium text-slate-900 dark:text-slate-100">
                          {item.quantity}
                        </span>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => handleQuickQuantityStep(item, 1)}
                            title="Increase quantity by 1"
                            className="w-6 h-6 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold text-xs cursor-pointer"
                          >
                            +
                          </button>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${stockBadge}`}
                        >
                          {stockLabel}
                        </span>
                      </div>
                    </td>
                    <td className="p-3">
                      {isAdmin ? (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            className={btnEdit}
                            onClick={() => openEditForm(item)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className={btnDelete}
                            onClick={() => handleDeleteItem(item.id)}
                          >
                            Delete
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">
                          View Only
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td
                  colSpan={isAdmin ? 6 : 5}
                  className="p-8 text-center text-slate-500 dark:text-slate-400"
                >
                  No items found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 mt-4 pt-3 border-t border-slate-200 dark:border-slate-800">
        <span className="text-sm text-slate-600 dark:text-slate-400">
          Page {page} of {totalPages} ({totalItems} total item
          {totalItems === 1 ? "" : "s"})
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            className={btnSecondary}
            disabled={page <= 1}
            onClick={() => loadItems(search, page - 1)}
          >
            ← Previous
          </button>
          <button
            type="button"
            className={btnSecondary}
            disabled={page >= totalPages}
            onClick={() => loadItems(search, page + 1)}
          >
            Next →
          </button>
        </div>
      </div>

      {/* Live API Activity Inspector showing real requests used by Dashboard operations */}
      {lastApiLog && (
        <div className="mt-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Last API Operation:</span>
              <span className="px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-900/50 text-blue-800 dark:text-blue-300 font-bold">
                {lastApiLog.method}
              </span>
              <code className="text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-800">
                {lastApiLog.url}
              </code>
              <span
                className={`px-2 py-0.5 rounded font-semibold ${lastApiLog.status >= 200 && lastApiLog.status < 300
                  ? "bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300"
                  : "bg-red-100 dark:bg-red-900/50 text-red-800 dark:text-red-300"
                  }`}
              >
                HTTP {lastApiLog.status}
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                Accept: <code>{lastApiLog.requestHeaders?.Accept}</code>
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowApiLog((prev) => !prev)}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              {showApiLog ? "Hide Details" : "Show Details"}
            </button>
          </div>
          {showApiLog && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-2">
              <div>
                <p className="text-[11px] font-semibold uppercase text-slate-500 dark:text-slate-400 mb-1">
                  Request Headers &amp; Payload
                </p>
                <pre className="p-2.5 rounded-lg bg-slate-900 text-slate-100 text-[11px] overflow-x-auto max-h-44">
                  {JSON.stringify(
                    {
                      headers: lastApiLog.requestHeaders,
                      payload: lastApiLog.requestPayload,
                    },
                    null,
                    2
                  )}
                </pre>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase text-slate-500 dark:text-slate-400 mb-1">
                  Response Body ({lastApiLog.responseHeaders?.["content-type"] || "json"})
                </p>
                <pre className="p-2.5 rounded-lg bg-slate-900 text-slate-100 text-[11px] overflow-x-auto max-h-44">
                  {lastApiLog.responseBody}
                </pre>
              </div>
            </div>
          )}
        </div>
      )}
    </>,
    "Manage stock items, bulk JSON/Excel imports, pagination, sorting, and live API inspection"
  );
}
