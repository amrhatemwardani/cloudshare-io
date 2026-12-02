// AWS Cognito configuration for CloudShare (public SPA client, no client secret)
const COGNITO_CONFIG = {
  region: "us-east-1",
  userPoolId: "us-east-1_GKq2tFBTO",
  clientId: "4ks22f1nu61qnqpcho2b8l3oor",
  domain: "https://us-east-1gkq2tfbto.auth.us-east-1.amazoncognito.com",
  scopes: "openid email phone"
};

// Keys used to store PKCE state, tokens, and cross-page auth errors in sessionStorage
const AUTH_STORAGE_KEYS = {
  verifier: "cloudshare_pkce_verifier",
  state: "cloudshare_oauth_state",
  tokens: "cloudshare_cognito_tokens",
  authError: "cloudshare_auth_error"
};

// Dashboard header elements (index.html)
const authUserControls = document.getElementById("auth-user-controls");
const authUserEmailEl = document.getElementById("auth-user-email");
const logoutBtn = document.getElementById("logout-btn");

// Login page elements (login.html)
const authAlertEl = document.getElementById("auth-alert");
const authSuccessEl = document.getElementById("auth-success");
const authForm = document.getElementById("auth-form");
const emailInput = document.getElementById("email-input");
const passwordInput = document.getElementById("password-input");
const submitBtn = document.getElementById("submit-btn");
const tabLoginBtn = document.getElementById("tab-login");
const tabSignupBtn = document.getElementById("tab-signup");
const authHeadingEl = document.getElementById("auth-heading");
const authDescriptionEl = document.getElementById("auth-description");
const forgotPasswordLink = document.getElementById("forgot-password-link");
const switchPromptText = document.getElementById("switch-prompt-text");
const switchModeLink = document.getElementById("switch-mode-link");
const togglePasswordBtn = document.getElementById("toggle-password-btn");
const eyeOpenIcon = document.getElementById("eye-open-icon");
const eyeClosedIcon = document.getElementById("eye-closed-icon");

// Required Cognito signup fields & verification form (login.html)
const signupFieldsEl = document.getElementById("signup-fields");
const nameInput = document.getElementById("name-input");
const usernameInput = document.getElementById("username-input");
const phoneInput = document.getElementById("phone-input");
const birthdateInput = document.getElementById("birthdate-input");
const genderInput = document.getElementById("gender-input");
const timezoneInput = document.getElementById("timezone-input");
const addressInput = document.getElementById("address-input");
const profileUrlInput = document.getElementById("profile-url-input");
const pictureUrlInput = document.getElementById("picture-url-input");
const segmentedSwitchEl = document.getElementById("segmented-switch");
const switchPromptEl = document.getElementById("switch-prompt");
const confirmForm = document.getElementById("confirm-form");
const otpGridEl = document.getElementById("otp-grid");
const otpBoxes = document.querySelectorAll(".otp-box");
const confirmSubmitBtn = document.getElementById("confirm-submit-btn");
const resendCodeBtn = document.getElementById("resend-code-btn");
const otpBackBtn = document.getElementById("otp-back-btn");

// Current form mode on login.html ("login" or "signup"), pending verification email, and timer
let authMode = "login";
let pendingConfirmEmail = "";
let resendTimerId = null;
let isVerifyingOtp = false;

/**
 * Computes the website root URI from the current location.
 * Strips /index.html, /login.html, or a trailing slash so redirect_uri and logout_uri
 * match Cognito's registered root URLs (http://localhost:5500 and https://cloudshare-io.vercel.app).
 */
function getAppBaseUri() {
  return (window.location.origin + window.location.pathname).replace(/\/(index\.html|login\.html|forgot-password\.html)?$/, "");
}

function isLoginPage() {
  return /\/login\.html$/i.test(window.location.pathname);
}

function isForgotPasswordPage() {
  return /\/forgot-password\.html$/i.test(window.location.pathname);
}

function redirectToLogin() {
  window.location.replace(new URL("login.html", window.location.href).href);
}

function redirectToDashboard() {
  window.location.replace(new URL("index.html", window.location.href).href);
}

function showAuthAlert(message) {
  sessionStorage.setItem(AUTH_STORAGE_KEYS.authError, message);
  if (authSuccessEl) authSuccessEl.classList.add("hidden");
  if (!authAlertEl) return;
  authAlertEl.textContent = message;
  authAlertEl.classList.remove("hidden");
}

function showAuthSuccess(message) {
  if (authAlertEl) authAlertEl.classList.add("hidden");
  if (!authSuccessEl) return;
  authSuccessEl.textContent = message;
  authSuccessEl.classList.remove("hidden");
}

function clearAuthAlert() {
  sessionStorage.removeItem(AUTH_STORAGE_KEYS.authError);
  if (authAlertEl) {
    authAlertEl.textContent = "";
    authAlertEl.classList.add("hidden");
  }
  if (authSuccessEl) {
    authSuccessEl.textContent = "";
    authSuccessEl.classList.add("hidden");
  }
}

function flushPendingAuthAlert() {
  const pendingError = sessionStorage.getItem(AUTH_STORAGE_KEYS.authError);
  if (!pendingError || !authAlertEl) return;
  sessionStorage.removeItem(AUTH_STORAGE_KEYS.authError);
  authAlertEl.textContent = pendingError;
  authAlertEl.classList.remove("hidden");
}

/**
 * Encodes a Uint8Array as URL-safe Base64 without padding (required by PKCE).
 */
function toBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function generateRandomString(byteLength) {
  const randomBytes = new Uint8Array(byteLength);
  window.crypto.getRandomValues(randomBytes);
  return toBase64Url(randomBytes);
}

async function createCodeChallenge(verifier) {
  const encoder = new TextEncoder();
  const data = encoder.encode(verifier);
  const digest = await window.crypto.subtle.digest("SHA-256", data);
  return toBase64Url(new Uint8Array(digest));
}

function parseJwtPayload(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const json = decodeURIComponent(
      atob(padded)
        .split("")
        .map((char) => "%" + ("00" + char.charCodeAt(0).toString(16)).slice(-2))
        .join("")
    );
    return JSON.parse(json);
  } catch (error) {
    console.error("Failed to parse JWT payload:", error);
    return null;
  }
}

function saveTokens(tokenResponse) {
  const expiresInSeconds = Number(tokenResponse.expires_in) || 3600;
  const sessionData = {
    idToken: tokenResponse.id_token || "",
    accessToken: tokenResponse.access_token || "",
    refreshToken: tokenResponse.refresh_token || "",
    expiresAt: Date.now() + expiresInSeconds * 1000
  };
  sessionStorage.setItem(AUTH_STORAGE_KEYS.tokens, JSON.stringify(sessionData));
}

function clearTokens() {
  sessionStorage.removeItem(AUTH_STORAGE_KEYS.tokens);
}

function getActiveSession() {
  const raw = sessionStorage.getItem(AUTH_STORAGE_KEYS.tokens);
  if (!raw) return null;

  try {
    const session = JSON.parse(raw);
    const payload = parseJwtPayload(session.idToken);
    const jwtExpired = payload && payload.exp && Date.now() >= payload.exp * 1000;
    const localExpired = !session.expiresAt || Date.now() >= session.expiresAt;

    if (jwtExpired || localExpired) {
      clearTokens();
      showAuthAlert("Your session has expired. Please sign in again.");
      return null;
    }

    const email = (payload && payload.email) || "Signed-in user";
    const fullName = (payload && payload.name) || "";
    const preferredUsername = (payload && payload.preferred_username) || "";
    const displayName = fullName || preferredUsername || email.split("@")[0];

    return {
      ...session,
      email: email,
      displayName: displayName,
      profile: {
        name: fullName || "—",
        preferredUsername: preferredUsername || "—",
        email: email,
        phoneNumber: (payload && payload.phone_number) || "—",
        birthdate: (payload && payload.birthdate) || "—",
        gender: (payload && payload.gender) || "—",
        address: (payload && (payload.address && (payload.address.formatted || payload.address))) || "—",
        zoneinfo: (payload && payload.zoneinfo) || "—"
      }
    };
  } catch (error) {
    clearTokens();
    return null;
  }
}

function updateAuthUI(session) {
  if (!authUserControls || !authUserEmailEl) return;
  const userAvatarEl = document.getElementById("user-avatar");
  const welcomeMessageEl = document.getElementById("welcome-message");

  if (session) {
    authUserControls.classList.remove("hidden");
    authUserEmailEl.textContent = session.email;
    const initial = (session.displayName || session.email || "U").charAt(0).toUpperCase();
    if (userAvatarEl) userAvatarEl.textContent = initial;
    if (welcomeMessageEl) {
      welcomeMessageEl.textContent = `Welcome back, ${session.displayName}!`;
    }

    // Populate the Profile modal with Cognito ID token claims
    const modalAvatarEl = document.getElementById("profile-modal-avatar");
    const setField = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.textContent = value;
    };
    if (modalAvatarEl) modalAvatarEl.textContent = initial;
    setField("profile-name", session.profile.name);
    setField("profile-username", session.profile.preferredUsername);
    setField("profile-email", session.profile.email);
    setField("profile-phone", session.profile.phoneNumber);
    setField("profile-birthdate", session.profile.birthdate);
    setField("profile-gender", session.profile.gender);
    setField("profile-address", session.profile.address);
    setField("profile-timezone", session.profile.zoneinfo);
  } else {
    authUserControls.classList.add("hidden");
    authUserEmailEl.textContent = "";
    if (userAvatarEl) userAvatarEl.textContent = "U";
    if (welcomeMessageEl) welcomeMessageEl.textContent = "Welcome back!";
  }
}

/**
 * Calls the public AWS Cognito User Pool JSON API (InitiateAuth / SignUp).
 */
async function cognitoIdpRequest(action, payload) {
  const endpoint = `https://cognito-idp.${COGNITO_CONFIG.region}.amazonaws.com/`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-amz-json-1.1",
      "X-Amz-Target": `AWSCognitoIdentityProviderService.${action}`
    },
    body: JSON.stringify(payload)
  });

  let data = null;
  try {
    data = await response.json();
  } catch (parseError) {
    data = null;
  }

  if (!response.ok) {
    const errorType = data && data.__type ? data.__type.split("#").pop() : "";
    const message = (data && data.message) || `Authentication request failed (${response.status}).`;
    const err = new Error(message);
    err.code = errorType;
    throw err;
  }

  return data;
}

/**
 * Authenticates directly with email & password via Cognito InitiateAuth (USER_PASSWORD_AUTH).
 */
async function loginWithEmailPassword(email, password) {
  const data = await cognitoIdpRequest("InitiateAuth", {
    AuthFlow: "USER_PASSWORD_AUTH",
    ClientId: COGNITO_CONFIG.clientId,
    AuthParameters: {
      USERNAME: email,
      PASSWORD: password
    }
  });

  if (data && data.AuthenticationResult && data.AuthenticationResult.IdToken) {
    saveTokens({
      id_token: data.AuthenticationResult.IdToken,
      access_token: data.AuthenticationResult.AccessToken,
      refresh_token: data.AuthenticationResult.RefreshToken,
      expires_in: data.AuthenticationResult.ExpiresIn
    });
    clearAuthAlert();
    redirectToDashboard();
    return;
  }

  if (data && data.ChallengeName) {
    throw new Error(`Additional verification (${data.ChallengeName}) is required. Please use Cognito Managed Login below.`);
  }

  throw new Error("Cognito did not return authentication tokens.");
}

/**
 * Collects and validates the required Cognito attributes from the Create account form.
 */
function getSignupAttributes(email) {
  const fullName = nameInput ? nameInput.value.trim() : "";
  const preferredUsername = usernameInput ? usernameInput.value.trim() : "";
  const phone = phoneInput ? phoneInput.value.trim() : "";
  const birthdate = birthdateInput ? birthdateInput.value.trim() : "";
  const gender = genderInput ? genderInput.value.trim() : "";
  const timezone = timezoneInput ? timezoneInput.value.trim() : "";
  const address = addressInput ? addressInput.value.trim() : "";
  const profileUrl = profileUrlInput ? profileUrlInput.value.trim() : "";
  const pictureUrl = pictureUrlInput ? pictureUrlInput.value.trim() : "";

  if (!fullName || !preferredUsername || !phone || !birthdate || !gender || !timezone || !address || !profileUrl || !pictureUrl) {
    throw new Error("Please fill in all required account details.");
  }

  // Cognito requires E.164 phone format (e.g. +201001234567)
  if (!/^\+[1-9]\d{6,14}$/.test(phone)) {
    throw new Error("Phone number must be in international format starting with + (e.g. +201001234567).");
  }

  // Cognito updated_at expects a Unix timestamp in seconds as a string
  const updatedAt = String(Math.floor(Date.now() / 1000));

  return [
    { Name: "email", Value: email },
    { Name: "name", Value: fullName },
    { Name: "preferred_username", Value: preferredUsername },
    { Name: "phone_number", Value: phone },
    { Name: "birthdate", Value: birthdate },
    { Name: "gender", Value: gender },
    { Name: "zoneinfo", Value: timezone },
    { Name: "address", Value: address },
    { Name: "profile", Value: profileUrl },
    { Name: "picture", Value: pictureUrl },
    { Name: "updated_at", Value: updatedAt }
  ];
}

/**
 * Registers a new user directly via Cognito SignUp with all required User Pool attributes.
 */
async function signUpWithEmailPassword(email, password) {
  const userAttributes = getSignupAttributes(email);

  const data = await cognitoIdpRequest("SignUp", {
    ClientId: COGNITO_CONFIG.clientId,
    Username: email,
    Password: password,
    UserAttributes: userAttributes
  });

  if (data && data.UserConfirmed) {
    setAuthMode("login");
    showAuthSuccess("Account created! You can now log in with your email and password.");
    return;
  }

  showOtpVerificationScreen(email);
  showAuthSuccess("Account created! Enter the 6-digit code sent to your email.");
}

/**
 * Transitions the login card into the 6-digit OTP verification view.
 */
function showOtpVerificationScreen(email) {
  pendingConfirmEmail = email;
  if (authForm) authForm.classList.add("hidden");
  if (segmentedSwitchEl) segmentedSwitchEl.classList.add("hidden");
  if (switchPromptEl) switchPromptEl.classList.add("hidden");
  if (confirmForm) confirmForm.classList.remove("hidden");
  if (authHeadingEl) authHeadingEl.textContent = "Verify your email";
  if (authDescriptionEl) {
    authDescriptionEl.textContent = `We sent a 6-digit verification code to ${email}.`;
  }
  clearOtpInputs();
  startResendCountdown(60);
  if (otpBoxes.length > 0) otpBoxes[0].focus();
}

/**
 * Returns from the OTP verification screen back to the Create account form.
 */
function hideOtpVerificationScreen() {
  stopResendCountdown();
  if (confirmForm) confirmForm.classList.add("hidden");
  if (authForm) authForm.classList.remove("hidden");
  if (segmentedSwitchEl) segmentedSwitchEl.classList.remove("hidden");
  if (switchPromptEl) switchPromptEl.classList.remove("hidden");
  setAuthMode("signup");
}

/**
 * Confirms a newly registered user account with the 6-digit email verification code.
 */
async function confirmSignUpCode(email, code) {
  await cognitoIdpRequest("ConfirmSignUp", {
    ClientId: COGNITO_CONFIG.clientId,
    Username: email,
    ConfirmationCode: code
  });

  stopResendCountdown();
  pendingConfirmEmail = "";
  if (confirmForm) confirmForm.classList.add("hidden");
  if (authForm) authForm.classList.remove("hidden");
  if (segmentedSwitchEl) segmentedSwitchEl.classList.remove("hidden");
  if (switchPromptEl) switchPromptEl.classList.remove("hidden");
  setAuthMode("login");
  if (emailInput && email) emailInput.value = email;
  showAuthSuccess("Email verified! You can now log in with your email and password.");
}

/**
 * Requests Cognito to resend the email verification code.
 */
async function resendConfirmationCode(email) {
  if (!email) {
    throw new Error("Missing email address for verification.");
  }

  await cognitoIdpRequest("ResendConfirmationCode", {
    ClientId: COGNITO_CONFIG.clientId,
    Username: email
  });
}

/**
 * Starts Cognito Managed Login, Signup, or Forgot Password using Authorization Code + PKCE.
 * @param {"login" | "signup" | "forgot"} mode
 */
async function startCognitoAuth(mode) {
  clearAuthAlert();

  if (window.location.protocol === "file:") {
    showAuthAlert("Cognito sign-in requires HTTP/HTTPS (e.g. http://localhost:5500 or Vercel), not file://.");
    return;
  }

  try {
    const verifier = generateRandomString(64);
    const state = generateRandomString(32);
    const challenge = await createCodeChallenge(verifier);

    sessionStorage.setItem(AUTH_STORAGE_KEYS.verifier, verifier);
    sessionStorage.setItem(AUTH_STORAGE_KEYS.state, state);

    let endpoint = "/oauth2/authorize";
    if (mode === "signup") endpoint = "/signup";
    else if (mode === "forgot") endpoint = "/forgotPassword";

    const params = new URLSearchParams({
      client_id: COGNITO_CONFIG.clientId,
      response_type: "code",
      scope: COGNITO_CONFIG.scopes,
      redirect_uri: getAppBaseUri(),
      state: state,
      code_challenge_method: "S256",
      code_challenge: challenge
    });

    window.location.href = `${COGNITO_CONFIG.domain}${endpoint}?${params.toString()}`;
  } catch (error) {
    console.error("Failed to start Cognito authentication:", error);
    showAuthAlert("Could not start authentication. Please try again.");
  }
}

async function exchangeCodeForTokens(code, codeVerifier) {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: COGNITO_CONFIG.clientId,
    code: code,
    redirect_uri: getAppBaseUri(),
    code_verifier: codeVerifier
  });

  const response = await fetch(`${COGNITO_CONFIG.domain}/oauth2/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: body.toString()
  });

  let data = null;
  try {
    data = await response.json();
  } catch (parseError) {
    data = null;
  }

  if (!response.ok) {
    const detail = data && (data.error_description || data.error);
    throw new Error(detail || `Token exchange failed with status ${response.status}.`);
  }

  if (!data || !data.id_token || !data.access_token) {
    throw new Error("Cognito did not return valid authentication tokens.");
  }

  return data;
}

async function handleAuthCallback() {
  const params = new URLSearchParams(window.location.search);
  const errorParam = params.get("error");
  const errorDescription = params.get("error_description");
  const code = params.get("code");
  const returnedState = params.get("state");

  if (!errorParam && !code) {
    return;
  }

  const cleanUrl = window.location.origin + window.location.pathname;
  window.history.replaceState({}, document.title, cleanUrl);

  if (errorParam) {
    sessionStorage.removeItem(AUTH_STORAGE_KEYS.verifier);
    sessionStorage.removeItem(AUTH_STORAGE_KEYS.state);
    showAuthAlert(errorDescription || `Authentication error: ${errorParam}`);
    return;
  }

  const expectedState = sessionStorage.getItem(AUTH_STORAGE_KEYS.state);
  const codeVerifier = sessionStorage.getItem(AUTH_STORAGE_KEYS.verifier);

  sessionStorage.removeItem(AUTH_STORAGE_KEYS.state);
  sessionStorage.removeItem(AUTH_STORAGE_KEYS.verifier);

  if (!expectedState || returnedState !== expectedState) {
    showAuthAlert("Security check failed (invalid OAuth state). Please try logging in again.");
    return;
  }

  if (!codeVerifier) {
    showAuthAlert("Missing PKCE verifier. Please try logging in again.");
    return;
  }

  try {
    const tokenData = await exchangeCodeForTokens(code, codeVerifier);
    saveTokens(tokenData);
    clearAuthAlert();
  } catch (error) {
    console.error("OAuth callback error:", error);
    clearTokens();
    showAuthAlert(error.message || "Could not complete sign-in. Please try again.");
  }
}

function logoutUser() {
  clearTokens();
  clearAuthAlert();
  sessionStorage.removeItem(AUTH_STORAGE_KEYS.state);
  sessionStorage.removeItem(AUTH_STORAGE_KEYS.verifier);

  if (window.location.protocol === "file:") {
    redirectToLogin();
    return;
  }

  const params = new URLSearchParams({
    client_id: COGNITO_CONFIG.clientId,
    logout_uri: getAppBaseUri()
  });

  window.location.href = `${COGNITO_CONFIG.domain}/logout?${params.toString()}`;
}

/**
 * Switches login.html UI between Log in and Create account modes.
 */
function setAuthMode(mode) {
  authMode = mode;
  clearAuthAlert();

  if (!tabLoginBtn || !tabSignupBtn) return;

  const isLogin = mode === "login";
  tabLoginBtn.classList.toggle("active", isLogin);
  tabSignupBtn.classList.toggle("active", !isLogin);
  tabLoginBtn.setAttribute("aria-selected", String(isLogin));
  tabSignupBtn.setAttribute("aria-selected", String(!isLogin));

  if (authHeadingEl) authHeadingEl.textContent = isLogin ? "Welcome back!" : "Create your account";
  if (authDescriptionEl) {
    authDescriptionEl.textContent = isLogin
      ? "Enter your email and password to access your cloud space."
      : "Sign up with your email and password to start using CloudShare.";
  }
  if (submitBtn) submitBtn.textContent = isLogin ? "Log in" : "Create account";
  if (signupFieldsEl) signupFieldsEl.classList.toggle("hidden", isLogin);
  if (confirmForm) confirmForm.classList.add("hidden");
  if (authForm) authForm.classList.remove("hidden");
  if (!isLogin && timezoneInput && !timezoneInput.value) {
    try {
      timezoneInput.value = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch (e) {
      timezoneInput.value = "UTC";
    }
  }
  if (forgotPasswordLink) forgotPasswordLink.classList.toggle("hidden", !isLogin);
  if (switchPromptText) {
    switchPromptText.textContent = isLogin ? "Don't have an account?" : "Already have an account?";
  }
  if (switchModeLink) switchModeLink.textContent = isLogin ? "Create account" : "Log in";
  if (passwordInput) {
    passwordInput.setAttribute("autocomplete", isLogin ? "current-password" : "new-password");
  }
}

// Wire up login.html interactions
if (tabLoginBtn) tabLoginBtn.addEventListener("click", () => setAuthMode("login"));
if (tabSignupBtn) tabSignupBtn.addEventListener("click", () => setAuthMode("signup"));

if (switchModeLink) {
  switchModeLink.addEventListener("click", () => {
    setAuthMode(authMode === "login" ? "signup" : "login");
  });
}

if (togglePasswordBtn && passwordInput) {
  togglePasswordBtn.addEventListener("click", () => {
    const isHidden = passwordInput.type === "password";
    passwordInput.type = isHidden ? "text" : "password";
    togglePasswordBtn.setAttribute("aria-pressed", String(isHidden));
    togglePasswordBtn.setAttribute("aria-label", isHidden ? "Hide password" : "Show password");
    if (eyeOpenIcon) eyeOpenIcon.classList.toggle("hidden", isHidden);
    if (eyeClosedIcon) eyeClosedIcon.classList.toggle("hidden", !isHidden);
  });
}

if (authForm) {
  authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearAuthAlert();

    const email = emailInput ? emailInput.value.trim() : "";
    const password = passwordInput ? passwordInput.value : "";

    if (!email || !password) {
      showAuthAlert("Please enter both your email address and password.");
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = authMode === "login" ? "Signing in..." : "Creating account...";
    }

    try {
      if (authMode === "login") {
        await loginWithEmailPassword(email, password);
      } else {
        await signUpWithEmailPassword(email, password);
      }
    } catch (error) {
      console.error("Cognito direct auth error:", error);
      // Provide an actionable message if ALLOW_USER_PASSWORD_AUTH is not enabled on the App Client
      if (error.code === "InvalidParameterException" && /USER_PASSWORD_AUTH/i.test(error.message)) {
        showAuthAlert(
          "Direct password login is not enabled on this Cognito App Client yet (ALLOW_USER_PASSWORD_AUTH)."
        );
      } else {
        showAuthAlert(error.message || "Authentication failed. Please check your details and try again.");
      }
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = authMode === "login" ? "Log in" : "Create account";
      }
    }
  });
}

function getOtpCode() {
  return Array.from(otpBoxes).map((box) => box.value.trim()).join("");
}

function clearOtpInputs() {
  otpBoxes.forEach((box) => {
    box.value = "";
    box.classList.remove("filled");
  });
}

function triggerOtpShake() {
  if (!otpGridEl) return;
  otpGridEl.classList.remove("otp-shake");
  void otpGridEl.offsetWidth;
  otpGridEl.classList.add("otp-shake");
}

function stopResendCountdown() {
  if (resendTimerId) {
    clearInterval(resendTimerId);
    resendTimerId = null;
  }
}

function startResendCountdown(seconds) {
  stopResendCountdown();
  if (!resendCodeBtn) return;

  let remaining = seconds;
  resendCodeBtn.disabled = true;
  resendCodeBtn.textContent = `Resend in ${remaining}s`;

  resendTimerId = setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      stopResendCountdown();
      resendCodeBtn.disabled = false;
      resendCodeBtn.textContent = "Resend code";
      return;
    }
    resendCodeBtn.textContent = `Resend in ${remaining}s`;
  }, 1000);
}

// Configure 6-box OTP interactions: auto-advance, backspace, arrow keys, and paste
otpBoxes.forEach((box, index) => {
  box.addEventListener("input", (event) => {
    const digits = event.target.value.replace(/\D/g, "");
    if (!digits) {
      box.value = "";
      box.classList.remove("filled");
      return;
    }

    // Handle multi-digit input (e.g. mobile OS autofill) across boxes
    if (digits.length > 1) {
      for (let i = 0; i < digits.length && index + i < otpBoxes.length; i += 1) {
        otpBoxes[index + i].value = digits[i];
        otpBoxes[index + i].classList.add("filled");
      }
      const nextIndex = Math.min(index + digits.length, otpBoxes.length - 1);
      otpBoxes[nextIndex].focus();
      return;
    }

    box.value = digits;
    box.classList.add("filled");
    if (index < otpBoxes.length - 1) {
      otpBoxes[index + 1].focus();
    }
  });

  box.addEventListener("keydown", (event) => {
    if (event.key === "Backspace") {
      if (box.value === "" && index > 0) {
        otpBoxes[index - 1].value = "";
        otpBoxes[index - 1].classList.remove("filled");
        otpBoxes[index - 1].focus();
        event.preventDefault();
      } else {
        box.classList.remove("filled");
      }
    } else if (event.key === "ArrowLeft" && index > 0) {
      otpBoxes[index - 1].focus();
    } else if (event.key === "ArrowRight" && index < otpBoxes.length - 1) {
      otpBoxes[index + 1].focus();
    }
  });

  box.addEventListener("paste", (event) => {
    event.preventDefault();
    const pasted = (event.clipboardData || window.clipboardData).getData("text");
    const digits = pasted.replace(/\D/g, "").slice(0, otpBoxes.length);
    if (!digits) return;

    clearOtpInputs();
    for (let i = 0; i < digits.length; i += 1) {
      otpBoxes[i].value = digits[i];
      otpBoxes[i].classList.add("filled");
    }
    const focusIndex = Math.min(digits.length, otpBoxes.length - 1);
    otpBoxes[focusIndex].focus();
  });
});

if (resendCodeBtn) {
  resendCodeBtn.addEventListener("click", async () => {
    if (resendCodeBtn.disabled) return;
    clearAuthAlert();
    resendCodeBtn.disabled = true;
    resendCodeBtn.textContent = "Sending...";

    try {
      if (isForgotPasswordPage()) {
        await cognitoIdpRequest("ForgotPassword", {
          ClientId: COGNITO_CONFIG.clientId,
          Username: pendingConfirmEmail
        });
      } else {
        await resendConfirmationCode(pendingConfirmEmail);
      }
      showAuthSuccess("A new verification code was sent to your email.");
      startResendCountdown(60);
    } catch (error) {
      console.error("Cognito resend code error:", error);
      showAuthAlert(error.message || "Could not resend verification code. Please try again.");
      resendCodeBtn.disabled = false;
      resendCodeBtn.textContent = "Resend code";
    }
  });
}

if (otpBackBtn) {
  otpBackBtn.addEventListener("click", hideOtpVerificationScreen);
}

if (confirmForm) {
  confirmForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (isVerifyingOtp) return;
    clearAuthAlert();

    const code = getOtpCode();
    if (code.length !== 6) {
      triggerOtpShake();
      showAuthAlert("Please enter the complete 6-digit verification code.");
      return;
    }

    isVerifyingOtp = true;
    if (confirmSubmitBtn) {
      confirmSubmitBtn.disabled = true;
      confirmSubmitBtn.textContent = "Verifying...";
    }

    try {
      await confirmSignUpCode(pendingConfirmEmail, code);
    } catch (error) {
      console.error("Cognito ConfirmSignUp error:", error);
      triggerOtpShake();
      showAuthAlert(error.message || "Invalid or expired verification code. Please try again.");
    } finally {
      isVerifyingOtp = false;
      if (confirmSubmitBtn) {
        confirmSubmitBtn.disabled = false;
        confirmSubmitBtn.textContent = "Verify account";
      }
    }
  });
}

// Wire up dashboard logout button & profile modal
if (logoutBtn) {
  logoutBtn.addEventListener("click", logoutUser);
}

const openProfileBtn = document.getElementById("open-profile-btn");
const closeProfileBtn = document.getElementById("close-profile-btn");
const profileModalEl = document.getElementById("profile-modal");

if (openProfileBtn && profileModalEl) {
  openProfileBtn.addEventListener("click", () => {
    profileModalEl.classList.remove("hidden");
  });
}

if (closeProfileBtn && profileModalEl) {
  closeProfileBtn.addEventListener("click", () => {
    profileModalEl.classList.add("hidden");
  });
}

if (profileModalEl) {
  profileModalEl.addEventListener("click", (event) => {
    if (event.target === profileModalEl) {
      profileModalEl.classList.add("hidden");
    }
  });
}

// Wire up forgot-password.html (Cognito ForgotPassword & ConfirmForgotPassword)
const forgotEmailForm = document.getElementById("forgot-email-form");
const forgotEmailInput = document.getElementById("forgot-email-input");
const forgotSendBtn = document.getElementById("forgot-send-btn");
const forgotResetForm = document.getElementById("forgot-reset-form");
const newPasswordInput = document.getElementById("new-password-input");
const forgotResetBtn = document.getElementById("forgot-reset-btn");
const toggleNewPasswordBtn = document.getElementById("toggle-new-password-btn");
const newEyeOpen = document.getElementById("new-eye-open");
const newEyeClosed = document.getElementById("new-eye-closed");
const forgotHeadingEl = document.getElementById("forgot-heading");
const forgotDescriptionEl = document.getElementById("forgot-description");

if (toggleNewPasswordBtn && newPasswordInput) {
  toggleNewPasswordBtn.addEventListener("click", () => {
    const isHidden = newPasswordInput.type === "password";
    newPasswordInput.type = isHidden ? "text" : "password";
    toggleNewPasswordBtn.setAttribute("aria-pressed", String(isHidden));
    toggleNewPasswordBtn.setAttribute("aria-label", isHidden ? "Hide password" : "Show password");
    if (newEyeOpen) newEyeOpen.classList.toggle("hidden", isHidden);
    if (newEyeClosed) newEyeClosed.classList.toggle("hidden", !isHidden);
  });
}

if (forgotEmailForm) {
  forgotEmailForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearAuthAlert();

    const email = forgotEmailInput ? forgotEmailInput.value.trim() : "";
    if (!email) {
      showAuthAlert("Please enter your email address.");
      return;
    }

    if (forgotSendBtn) {
      forgotSendBtn.disabled = true;
      forgotSendBtn.textContent = "Sending code...";
    }

    try {
      await cognitoIdpRequest("ForgotPassword", {
        ClientId: COGNITO_CONFIG.clientId,
        Username: email
      });

      pendingConfirmEmail = email;
      forgotEmailForm.classList.add("hidden");
      if (forgotResetForm) forgotResetForm.classList.remove("hidden");
      if (forgotHeadingEl) forgotHeadingEl.textContent = "Enter reset code";
      if (forgotDescriptionEl) {
        forgotDescriptionEl.textContent = `We sent a 6-digit reset code to ${email}.`;
      }
      clearOtpInputs();
      startResendCountdown(60);
      if (otpBoxes.length > 0) otpBoxes[0].focus();
      showAuthSuccess("Reset code sent! Check your email.");
    } catch (error) {
      console.error("Cognito ForgotPassword error:", error);
      showAuthAlert(error.message || "Could not send reset code. Please check your email and try again.");
    } finally {
      if (forgotSendBtn) {
        forgotSendBtn.disabled = false;
        forgotSendBtn.textContent = "Send reset code";
      }
    }
  });
}

if (forgotResetForm) {
  forgotResetForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearAuthAlert();

    const code = getOtpCode();
    const newPassword = newPasswordInput ? newPasswordInput.value : "";

    if (code.length !== 6) {
      triggerOtpShake();
      showAuthAlert("Please enter the complete 6-digit reset code.");
      return;
    }

    if (!newPassword) {
      showAuthAlert("Please enter a new password.");
      return;
    }

    if (forgotResetBtn) {
      forgotResetBtn.disabled = true;
      forgotResetBtn.textContent = "Resetting...";
    }

    try {
      await cognitoIdpRequest("ConfirmForgotPassword", {
        ClientId: COGNITO_CONFIG.clientId,
        Username: pendingConfirmEmail,
        ConfirmationCode: code,
        Password: newPassword
      });

      stopResendCountdown();
      showAuthSuccess("Password reset successfully! Redirecting to login...");
      setTimeout(() => {
        redirectToLogin();
      }, 1200);
    } catch (error) {
      console.error("Cognito ConfirmForgotPassword error:", error);
      triggerOtpShake();
      showAuthAlert(error.message || "Could not reset password. Please check your code and password.");
    } finally {
      if (forgotResetBtn) {
        forgotResetBtn.disabled = false;
        forgotResetBtn.textContent = "Reset password";
      }
    }
  });
}

/**
 * Processes any Cognito OAuth callback first, then enforces route protection.
 */
(async function initAuth() {
  await handleAuthCallback();
  const session = getActiveSession();

  if (isLoginPage() || isForgotPasswordPage()) {
    if (session) {
      redirectToDashboard();
      return;
    }
    flushPendingAuthAlert();
    return;
  }

  if (!session) {
    redirectToLogin();
    return;
  }

  updateAuthUI(session);
  window.dispatchEvent(new CustomEvent("cloudshare:auth-ready"));
})();
