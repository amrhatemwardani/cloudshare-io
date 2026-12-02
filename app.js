// Configuration kept at the top for later AWS S3 integration (not used in demo mode)
const CONFIG = { bucketName: "cloudshare-io", region: "us-east-1" };

// Stores the live file list fetched from the backend API
let files = [];

// Constants for validation and storage calculations (using binary bytes: 1 KB = 1024 B)
const ALLOWED_EXTENSIONS = ["pdf", "docx", "png", "jpg", "jpeg"];
const ALLOWED_CATEGORIES = ["documents", "images", "reports"];
const MIME_TYPES_BY_EXTENSION = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg"
};
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB (frontend validation only)
const STORAGE_LIMIT_BYTES = 5 * 1024 * 1024 * 1024; // 5 GB

// Track which category tab is active, search filter, and which file the user picked
let activeCategory = "all";
let searchQuery = "";
let selectedFile = null;
let isUploading = false;

// Grab references to HTML elements once so we don't query the DOM repeatedly
const dropZone = document.getElementById("drop-zone");
const fileInput = document.getElementById("file-input");
const selectedFileNameEl = document.getElementById("selected-file-name");
const categorySelect = document.getElementById("category-select");
const uploadBtn = document.getElementById("upload-btn");

const progressWrapper = document.getElementById("progress-wrapper");
const progressFill = document.getElementById("progress-fill");
const progressPercent = document.getElementById("progress-percent");
const errorMessageEl = document.getElementById("error-message");
const successMessageEl = document.getElementById("success-message");

const statTotalFilesEl = document.getElementById("stat-total-files");
const statTotalStorageEl = document.getElementById("stat-total-storage");
const statDocumentsEl = document.getElementById("stat-documents");
const statImagesEl = document.getElementById("stat-images");
const statReportsEl = document.getElementById("stat-reports");

const storageSummaryEl = document.getElementById("storage-summary");
const storageFillEl = document.getElementById("storage-fill");
const storageProgressBarEl = document.getElementById("storage-progressbar");

const tabButtons = document.querySelectorAll(".tab-btn");
const navItems = document.querySelectorAll(".nav-item[data-category]");
const folderCards = document.querySelectorAll(".folder-card[data-folder]");
const filesTbody = document.getElementById("files-tbody");
const emptyStateEl = document.getElementById("empty-state");
const filesTotalPillEl = document.getElementById("files-total-pill");
const sidebarSearchEl = document.getElementById("sidebar-search");
const filesSearchEl = document.getElementById("files-search");
const seeAllBtn = document.getElementById("see-all-btn");
const refreshBtn = document.getElementById("refresh-btn");
const sidebarEl = document.getElementById("sidebar");
const sidebarBackdropEl = document.getElementById("sidebar-backdrop");
const mobileMenuBtn = document.getElementById("mobile-menu-btn");

const folderDocumentsMetaEl = document.getElementById("folder-documents-meta");
const folderImagesMetaEl = document.getElementById("folder-images-meta");
const folderReportsMetaEl = document.getElementById("folder-reports-meta");
const storageDonutEl = document.getElementById("storage-donut");
const legendDocumentsEl = document.getElementById("legend-documents");
const legendImagesEl = document.getElementById("legend-images");
const legendReportsEl = document.getElementById("legend-reports");
const legendFreeEl = document.getElementById("legend-free");
const recentActivityListEl = document.getElementById("recent-activity-list");

/**
 * Converts a raw byte count into a human-readable string (B, KB, MB, or GB).
 * We do this so users see "2.34 MB" instead of "2457600".
 */
function formatFileSize(bytes) {
  if (bytes === 0) return "0 B";

  const units = ["B", "KB", "MB", "GB"];
  const unitIndex = Math.floor(Math.log(bytes) / Math.log(1024));
  const safeIndex = Math.min(unitIndex, units.length - 1);
  const value = bytes / Math.pow(1024, safeIndex);

  // Keep whole numbers for Bytes, and 2 decimals for larger units
  const formatted = safeIndex === 0 ? value.toString() : value.toFixed(2);
  return `${formatted} ${units[safeIndex]}`;
}

/**
 * Hides both feedback banners before showing a new message or starting an upload.
 */
function clearMessages() {
  errorMessageEl.textContent = "";
  errorMessageEl.classList.add("hidden");
  successMessageEl.textContent = "";
  successMessageEl.classList.add("hidden");
}

function showError(text) {
  clearMessages();
  errorMessageEl.textContent = text;
  errorMessageEl.classList.remove("hidden");
}

function showSuccess(text) {
  clearMessages();
  successMessageEl.textContent = text;
  successMessageEl.classList.remove("hidden");
}

/**
 * Checks if the chosen file exists, has an allowed extension, and is under 10 MB.
 * Returns null when valid, or a clear error string when invalid.
 */
function validateFile(file) {
  if (!file) {
    return "Please select a file before clicking Upload.";
  }

  // Extract the extension after the last dot and lowercase it for case-insensitive matching
  const parts = file.name.split(".");
  const extension = parts.length > 1 ? parts.pop().toLowerCase() : "";

  if (!ALLOWED_EXTENSIONS.includes(extension)) {
    return "Invalid file type. Allowed types: PDF, DOCX, PNG, JPG, JPEG.";
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    return "File is too large. Maximum allowed size is 10 MB.";
  }

  return null;
}

/**
 * Checks that the chosen category is one of the allowed S3 folders.
 */
function validateCategory(category) {
  if (!ALLOWED_CATEGORIES.includes(category)) {
    return "Invalid category. Please choose documents, images, or reports.";
  }
  return null;
}

/**
 * Resolves a consistent MIME type for the file so the presigned URL request
 * and the S3 PUT request use the exact same Content-Type header.
 */
function getContentType(file) {
  if (file.type && file.type.trim() !== "") {
    return file.type;
  }

  const parts = file.name.split(".");
  const extension = parts.length > 1 ? parts.pop().toLowerCase() : "";
  return MIME_TYPES_BY_EXTENSION[extension] || "application/octet-stream";
}

/**
 * Stores the chosen file in memory ONLY (does not upload it yet).
 * This satisfies the rule that selecting a file must not trigger an upload.
 */
function handleFileSelection(file) {
  if (!file) return;

  clearMessages();
  selectedFile = file;
  selectedFileNameEl.textContent = `Selected: ${file.name} (${formatFileSize(file.size)})`;
}

/**
 * Updates the 5 dashboard cards and the 5 GB storage bar from demoFiles.
 */
function updateDashboard() {
  let totalBytes = 0;
  let documentsCount = 0;
  let imagesCount = 0;
  let reportsCount = 0;
  let documentsBytes = 0;
  let imagesBytes = 0;
  let reportsBytes = 0;

  // Loop once through files to compute all totals
  for (const file of files) {
    totalBytes += file.size;

    if (file.category === "documents") {
      documentsCount += 1;
      documentsBytes += file.size;
    } else if (file.category === "images") {
      imagesCount += 1;
      imagesBytes += file.size;
    } else if (file.category === "reports") {
      reportsCount += 1;
      reportsBytes += file.size;
    }
  }

  statTotalFilesEl.textContent = files.length;
  statTotalStorageEl.textContent = formatFileSize(totalBytes);
  statDocumentsEl.textContent = documentsCount;
  statImagesEl.textContent = imagesCount;
  statReportsEl.textContent = reportsCount;

  if (filesTotalPillEl) {
    filesTotalPillEl.textContent = `${files.length} Total`;
  }
  if (folderDocumentsMetaEl) {
    folderDocumentsMetaEl.textContent = `${documentsCount} files · ${formatFileSize(documentsBytes)}`;
  }
  if (folderImagesMetaEl) {
    folderImagesMetaEl.textContent = `${imagesCount} files · ${formatFileSize(imagesBytes)}`;
  }
  if (folderReportsMetaEl) {
    folderReportsMetaEl.textContent = `${reportsCount} files · ${formatFileSize(reportsBytes)}`;
  }

  // Calculate percentage of the 5 GB limit used, capped at 100%
  const usedPercent = Math.min((totalBytes / STORAGE_LIMIT_BYTES) * 100, 100);
  storageSummaryEl.textContent = `${formatFileSize(totalBytes)} of 5 GB used (${usedPercent.toFixed(2)}%)`;
  storageFillEl.style.width = `${usedPercent}%`;
  storageProgressBarEl.setAttribute("aria-valuenow", usedPercent.toFixed(1));

  // Update My Storage donut chart & legend
  if (storageDonutEl) {
    const deg = files.length > 0 ? Math.max((usedPercent / 100) * 360, 10) : 0;
    storageDonutEl.style.setProperty("--storage-deg", `${deg.toFixed(1)}deg`);
  }
  if (legendDocumentsEl) legendDocumentsEl.textContent = formatFileSize(documentsBytes);
  if (legendImagesEl) legendImagesEl.textContent = formatFileSize(imagesBytes);
  if (legendReportsEl) legendReportsEl.textContent = formatFileSize(reportsBytes);
  if (legendFreeEl) {
    legendFreeEl.textContent = formatFileSize(Math.max(STORAGE_LIMIT_BYTES - totalBytes, 0));
  }

  // Update Recent Activity list safely using createElement/textContent
  if (recentActivityListEl) {
    recentActivityListEl.replaceChildren();
    const recentFiles = files.slice(0, 5);
    if (recentFiles.length === 0) {
      const emptyLi = document.createElement("li");
      emptyLi.className = "activity-empty";
      emptyLi.textContent = "No recent activity yet.";
      recentActivityListEl.appendChild(emptyLi);
    } else {
      for (const file of recentFiles) {
        const li = document.createElement("li");
        li.className = "activity-item";

        const iconWrap = document.createElement("span");
        iconWrap.className = "activity-icon";
        iconWrap.setAttribute("aria-hidden", "true");
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", "M9 16h6v-6h4l-7-7-7 7h4zm-4 2h14v2H5z");
        svg.appendChild(path);
        iconWrap.appendChild(svg);

        const textWrap = document.createElement("div");
        textWrap.className = "activity-text";
        const nameEl = document.createElement("p");
        nameEl.className = "activity-name";
        nameEl.textContent = file.name;
        const dateEl = document.createElement("p");
        dateEl.className = "activity-date";
        dateEl.textContent = file.lastModified || "Uploaded";
        textWrap.append(nameEl, dateEl);

        li.append(iconWrap, textWrap);
        recentActivityListEl.appendChild(li);
      }
    }
  }
}

/**
 * Renders the files table based on the currently selected category tab and search query.
 */
function renderFiles() {
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleFiles = files.filter((file) => {
    const matchesCategory = activeCategory === "all" || file.category === activeCategory;
    const matchesSearch = !normalizedQuery || file.name.toLowerCase().includes(normalizedQuery);
    return matchesCategory && matchesSearch;
  });

  // Clear existing rows safely without using innerHTML
  filesTbody.replaceChildren();

  if (visibleFiles.length === 0) {
    emptyStateEl.textContent = files.length === 0
      ? "No files yet."
      : "No matching files found.";
    emptyStateEl.classList.remove("hidden");
    return;
  }

  emptyStateEl.classList.add("hidden");

  for (const file of visibleFiles) {
    const row = document.createElement("tr");

    // File name cell (using textContent protects against special characters in file names)
    const nameCell = document.createElement("td");
    nameCell.className = "file-name-cell";
    nameCell.setAttribute("data-label", "File Name");
    nameCell.textContent = file.name;

    // Category pill cell
    const categoryCell = document.createElement("td");
    categoryCell.setAttribute("data-label", "Category");
    const pill = document.createElement("span");
    pill.className = "category-pill";
    pill.textContent = file.category;
    categoryCell.appendChild(pill);

    // Formatted size cell
    const sizeCell = document.createElement("td");
    sizeCell.setAttribute("data-label", "Size");
    sizeCell.textContent = formatFileSize(file.size);

    // Last modified date cell
    const dateCell = document.createElement("td");
    dateCell.setAttribute("data-label", "Last Modified");
    dateCell.textContent = file.lastModified;

    // Download button cell (requests a presigned GET URL from the backend)
    const actionCell = document.createElement("td");
    actionCell.setAttribute("data-label", "Action");
    const downloadBtn = document.createElement("button");
    downloadBtn.type = "button";
    downloadBtn.className = "btn btn-outline";
    downloadBtn.textContent = "Download";
    downloadBtn.addEventListener("click", () => {
      downloadFile(file, downloadBtn);
    });
    actionCell.appendChild(downloadBtn);

    row.append(nameCell, categoryCell, sizeCell, dateCell, actionCell);
    filesTbody.appendChild(row);
  }
}

/**
 * Updates the upload progress bar UI (clamped between 0 and 100).
 */
function updateUploadProgress(percent) {
  const safePercent = Math.max(0, Math.min(100, Math.round(percent)));
  progressFill.style.width = `${safePercent}%`;
  progressPercent.textContent = `${safePercent}%`;
}

/**
 * Retrieves the Cognito Access Token from the active session in auth.js.
 * Redirects to login.html if the user is not authenticated or the session expired.
 */
function getAuthAccessToken() {
  const session = typeof getActiveSession === "function" ? getActiveSession() : null;
  if (!session || !session.accessToken) {
    if (typeof redirectToLogin === "function") {
      redirectToLogin();
    }
    return null;
  }
  return session.accessToken;
}

/**
 * Handles 401 Unauthorized responses by clearing expired tokens and redirecting to login.
 */
function handleUnauthorizedResponse() {
  if (typeof clearTokens === "function") clearTokens();
  if (typeof showAuthAlert === "function") {
    showAuthAlert("Your session has expired or is unauthorized. Please sign in again.");
  }
  if (typeof redirectToLogin === "function") {
    redirectToLogin();
  }
}

/**
 * Step A: Requests a short-lived S3 presigned PUT URL from API Gateway / Lambda.
 */
async function requestUploadUrl(fileName, contentType, category) {
  const accessToken = getAuthAccessToken();
  if (!accessToken) {
    throw new Error("Please sign in to upload files.");
  }

  let response;

  try {
    response = await fetch(`${API_BASE_URL}/upload-url`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`
      },
      body: JSON.stringify({
        fileName: fileName,
        contentType: contentType,
        category: category
      })
    });
  } catch (networkError) {
    throw new Error("Network or CORS error while contacting the upload API.");
  }

  if (response.status === 401) {
    handleUnauthorizedResponse();
    throw new Error("Your session has expired. Please sign in again.");
  }

  // Safely parse JSON even if the server returned an error page or empty body
  let data = null;
  try {
    data = await response.json();
  } catch (parseError) {
    data = null;
  }

  if (!response.ok) {
    const serverMessage = data && (data.message || data.error);
    throw new Error(serverMessage || `Upload API returned status ${response.status}.`);
  }

  if (!data || typeof data.uploadUrl !== "string" || !data.uploadUrl.trim()) {
    throw new Error("Upload API did not return a valid presigned URL.");
  }

  return data;
}

/**
 * Step B: Uploads the raw File directly to S3 using the presigned PUT URL.
 * Uses XMLHttpRequest so we can report real upload progress events.
 */
function uploadFileToS3(uploadUrl, file, contentType, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl, true);

    // Must match the exact Content-Type used when generating the presigned URL
    xhr.setRequestHeader("Content-Type", contentType);

    xhr.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable && typeof onProgress === "function") {
        // Cap at 99% until S3 confirms the PUT succeeded
        const percent = Math.min(99, Math.round((event.loaded / event.total) * 100));
        onProgress(percent);
      }
    });

    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
        return;
      }

      if (xhr.status === 403) {
        reject(new Error("S3 rejected the upload (403). The presigned URL may have expired or Content-Type/CORS did not match."));
        return;
      }

      reject(new Error(`S3 upload failed with status ${xhr.status}.`));
    });

    xhr.addEventListener("error", () => {
      reject(new Error("Network or CORS error while uploading directly to S3."));
    });

    xhr.addEventListener("abort", () => {
      reject(new Error("Upload was cancelled."));
    });

    // Send the raw File object directly (not FormData, not JSON)
    xhr.send(file);
  });
}

/**
 * Runs the complete 3-step S3 upload workflow:
 * 1) Request presigned URL, 2) PUT file directly to S3, 3) Refresh file list.
 */
async function uploadFile(file, category) {
  isUploading = true;
  uploadBtn.disabled = true;
  uploadBtn.textContent = "Uploading...";
  clearMessages();

  progressWrapper.classList.remove("hidden");
  updateUploadProgress(0);

  const contentType = getContentType(file);

  try {
    // Step A: Get presigned URL from API Gateway
    const urlData = await requestUploadUrl(file.name, contentType, category);

    // Step B: Upload file bytes directly to S3
    await uploadFileToS3(urlData.uploadUrl, file, contentType, updateUploadProgress);

    // Only show 100% after S3 confirms the PUT succeeded
    updateUploadProgress(100);

    // Step C: Refresh live file list, dashboard cards, and storage bar from S3
    await loadFiles();

    // Reset file picker state for the next upload
    selectedFile = null;
    fileInput.value = "";
    selectedFileNameEl.textContent = "No file selected";

    showSuccess(`"${file.name}" was uploaded to S3 (${category}) successfully.`);
  } catch (error) {
    console.error("S3 upload failed:", error);
    showError(error.message || "Upload failed. Please try again.");
  } finally {
    isUploading = false;
    uploadBtn.disabled = false;
    uploadBtn.textContent = "Upload File";
    progressWrapper.classList.add("hidden");
  }
}

// --- Event Listeners ---

// Clicking the drop zone opens the hidden file picker
dropZone.addEventListener("click", () => {
  fileInput.click();
});

// Allow keyboard users to trigger the file picker with Enter or Space
dropZone.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    fileInput.click();
  }
});

// Handle file selection from the OS file dialog
fileInput.addEventListener("change", (event) => {
  const file = event.target.files[0];
  handleFileSelection(file);
});

// Highlight the drop zone when a file is dragged over it
dropZone.addEventListener("dragover", (event) => {
  event.preventDefault();
  dropZone.classList.add("drag-over");
});

dropZone.addEventListener("dragleave", () => {
  dropZone.classList.remove("drag-over");
});

// Capture the dropped file without uploading it automatically
dropZone.addEventListener("drop", (event) => {
  event.preventDefault();
  dropZone.classList.remove("drag-over");

  const file = event.dataTransfer.files[0];
  handleFileSelection(file);
});

// Validate file + category and start the real S3 upload when the user clicks "Upload File"
uploadBtn.addEventListener("click", () => {
  if (isUploading) return;

  const fileError = validateFile(selectedFile);
  if (fileError) {
    showError(fileError);
    return;
  }

  const selectedCategory = categorySelect.value;
  const categoryError = validateCategory(selectedCategory);
  if (categoryError) {
    showError(categoryError);
    return;
  }

  uploadFile(selectedFile, selectedCategory);
});

/**
 * Syncs active category across underline tabs, sidebar navigation, and folder cards.
 */
function setActiveCategory(category) {
  activeCategory = category;

  tabButtons.forEach((btn) => {
    const isActive = btn.dataset.category === category;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-selected", String(isActive));
  });

  navItems.forEach((item) => {
    item.classList.toggle("active", item.dataset.category === category);
  });

  folderCards.forEach((card) => {
    card.classList.toggle("active", card.dataset.folder === category);
  });

  renderFiles();
}

tabButtons.forEach((button) => {
  button.addEventListener("click", () => {
    setActiveCategory(button.dataset.category);
  });
});

navItems.forEach((item) => {
  item.addEventListener("click", () => {
    setActiveCategory(item.dataset.category);
    if (sidebarEl) sidebarEl.classList.remove("open");
    if (sidebarBackdropEl) sidebarBackdropEl.classList.add("hidden");
  });
});

folderCards.forEach((card) => {
  card.addEventListener("click", () => {
    setActiveCategory(card.dataset.folder);
  });
});

if (seeAllBtn) {
  seeAllBtn.addEventListener("click", () => {
    setActiveCategory("all");
  });
}

function handleSearchInput(value) {
  searchQuery = value;
  if (sidebarSearchEl && sidebarSearchEl.value !== value) sidebarSearchEl.value = value;
  if (filesSearchEl && filesSearchEl.value !== value) filesSearchEl.value = value;
  renderFiles();
}

if (sidebarSearchEl) {
  sidebarSearchEl.addEventListener("input", (event) => handleSearchInput(event.target.value));
}
if (filesSearchEl) {
  filesSearchEl.addEventListener("input", (event) => handleSearchInput(event.target.value));
}

if (refreshBtn) {
  refreshBtn.addEventListener("click", () => loadFiles());
}

if (mobileMenuBtn && sidebarEl && sidebarBackdropEl) {
  mobileMenuBtn.addEventListener("click", () => {
    sidebarEl.classList.add("open");
    sidebarBackdropEl.classList.remove("hidden");
  });
  sidebarBackdropEl.addEventListener("click", () => {
    sidebarEl.classList.remove("open");
    sidebarBackdropEl.classList.add("hidden");
  });
}

// Set initial dashboard counts to 0 while real files load from the backend
updateDashboard();

// ---- Backend connection check (Phase 4, test only) ----

// The address of our API. It is not secret (it contains no keys).
const API_BASE_URL = "https://kumumcla60.execute-api.us-east-1.amazonaws.com";

/**
 * Fetches the live file list from the backend API and updates the page.
 */
async function loadFiles() {
  const accessToken = getAuthAccessToken();
  if (!accessToken) return;

  // Show a loading message in the files area while waiting for the API
  filesTbody.replaceChildren();
  emptyStateEl.textContent = "Loading files...";
  emptyStateEl.classList.remove("hidden");

  try {
    const response = await fetch(API_BASE_URL + "/files", {
      headers: {
        Authorization: `Bearer ${accessToken}`
      }
    });

    if (response.status === 401) {
      handleUnauthorizedResponse();
      return;
    }

    // Treat HTTP errors (like 404 or 500) as failures so they go to catch
    if (!response.ok) {
      throw new Error("Server returned status " + response.status);
    }

    const data = await response.json();

    // Convert each API item into the { key, name, category, size, lastModified } shape the UI expects
    files = (data.files || []).map((item) => {
      // Preserve the original S3 object key so downloads can request a presigned URL for it
      const key = item.key || "";
      const slashIndex = key.indexOf("/");
      const name = slashIndex !== -1 ? key.slice(slashIndex + 1) : key;

      // Turn ISO date string ("2026-11-28T16:12:00.000Z") into "2026-11-28"
      const lastModified = item.lastModified ? item.lastModified.split("T")[0] : "";

      return {
        key: key,
        name: name,
        category: item.category || "documents",
        size: Number(item.size) || 0,
        lastModified: lastModified
      };
    });

    // Update cards, storage bar, and table with the live data
    updateDashboard();
    renderFiles();
  } catch (error) {
    console.error("Failed to load files:", error);
    filesTbody.replaceChildren();
    emptyStateEl.textContent = "Could not load files from the backend. Please try again later.";
    emptyStateEl.classList.remove("hidden");
  }
}

/**
 * Requests a short-lived S3 presigned GET URL for a file and triggers browser download.
 */
async function downloadFile(file, button) {
  if (!file || !file.key) {
    showError("Cannot download this file because its S3 key is missing.");
    return;
  }

  const accessToken = getAuthAccessToken();
  if (!accessToken) {
    showError("Please sign in to download files.");
    return;
  }

  // Prevent repeated clicks while the download URL is being requested
  if (button.disabled) return;
  button.disabled = true;
  button.textContent = "Downloading...";
  clearMessages();

  try {
    const url = `${API_BASE_URL}/download-url?key=${encodeURIComponent(file.key)}`;
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`
      }
    });

    if (response.status === 401) {
      handleUnauthorizedResponse();
      return;
    }

    // Safely parse JSON even if the server returned an error page or empty body
    let data = null;
    try {
      data = await response.json();
    } catch (parseError) {
      data = null;
    }

    if (!response.ok) {
      const serverMessage = data && (data.message || data.error);
      throw new Error(serverMessage || `Download API returned status ${response.status}.`);
    }

    if (!data || typeof data.downloadUrl !== "string" || !data.downloadUrl.trim()) {
      throw new Error("Download API did not return a valid download URL.");
    }

    // Navigate to the presigned S3 URL so the browser downloads the file
    window.location.href = data.downloadUrl;
  } catch (error) {
    console.error("Download failed:", error);
    showError(error.message || "Could not download the file. Please try again.");
  } finally {
    button.disabled = false;
    button.textContent = "Download";
  }
}

// Load real files only when an authenticated session with an access token is ready
if (typeof getActiveSession === "function" && getActiveSession()) {
  loadFiles();
} else {
  window.addEventListener("cloudshare:auth-ready", () => {
    loadFiles();
  }, { once: true });
}

// Asks the backend "hello" and shows the result in a small badge
async function checkBackend() {
  // Create a small badge at the bottom-right of the page
  const badge = document.createElement("div");
  badge.style.cssText =
    "position:fixed;bottom:12px;right:12px;padding:8px 12px;" +
    "border-radius:8px;font:14px sans-serif;color:#fff;background:#666;";
  badge.textContent = "Checking backend...";
  document.body.appendChild(badge);

  try {
    const response = await fetch(API_BASE_URL + "/hello");

    // If the server answered with an error code, treat it as a failure
    if (!response.ok) {
      throw new Error("Server returned status " + response.status);
    }

    const data = await response.json();
    badge.textContent = "Backend connected: " + data.message;
    badge.style.background = "#1a8f3c"; // green
  } catch (error) {
    console.error("Backend check failed:", error);
    badge.textContent = "Backend not reachable";
    badge.style.background = "#c62828"; // red
  }
}

checkBackend();
