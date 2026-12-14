import { scrypt } from "scrypt-js";
import { Filter } from "glin-profanity";

interface Env {
  DB: D1Database;
  CF_TURNSTILE_SECRET_KEY: string;
  RESEND_API_KEY: string;
  ORANGE_PROTECTED_ADMIN_EMAIL: string;
  ORANGE_PROTECTED_ADMIN_USERNAME: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  CPOAUTH_CLIENT_ID: string;
  CPOAUTH_CLIENT_SECRET: string;
  // JWT 签名密钥（务必配置一个随机长字符串，与本地 backend 的 SECRET_KEY 保持一致）
  SECRET_KEY: string;
  // OAuth 应用审计只读密钥（用于定时抽查接口 /api/oauth/audit）
  OAUTH_AUDIT_KEY?: string;
}

type User = {
  id: number;
  email: string;
  username: string;
  password: string;
  orange_balance: number;
  last_sign_in_date: string | null;
  role: "admin" | "super_admin" | "user";
  is_banned?: number;
  ban_reason?: string | null;
  ban_duration_days?: number | null;
  banned_until?: string | null;
  github_id?: string | null;
  github_username?: string | null;
  cpoauth_id?: string | null;
  cpoauth_username?: string | null;
};

type Post = {
  id: number;
  user_id: number;
  username: string;
  title: string;
  content: string;
  created_at: string;
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });

// 敏感词过滤（中英文 + 变体词，命中替换为 ***）
// 英文用 wordBoundaries:true 精确词匹配（避免 class/grass 子串误报）；中文无空格边界，须 wordBoundaries:false。
function filterProfanity(text: string): { safe: boolean; filteredText: string; profaneWords: string[] } {
  const profaneWords: string[] = [];
  const enFilter = new Filter({
    languages: ["english"],
    wordBoundaries: true,
    detectLeetspeak: true,
    leetspeakLevel: "aggressive" as const,
    normalizeUnicode: true,
    replaceWith: "***"
  });
  const en = enFilter.checkProfanity(text);
  profaneWords.push(...en.profaneWords);
  let processed = en.processedText ?? text;
  const zhFilter = new Filter({
    languages: ["chinese"],
    wordBoundaries: false,
    detectLeetspeak: true,
    leetspeakLevel: "aggressive" as const,
    normalizeUnicode: true,
    replaceWith: "***",
    // 豁免常用字"逼"，避免"牛逼"误过滤（"傻逼"仍靠整词命中拦截）
    ignoreWords: ["逼"],
    // 补充内置词库缺失的常见中文网络敏感词/拼音缩写（如 SB/CNM 等）
    customWords: [
      "sb", "cnm", "cnmb", "nmd", "tmd", "wqnmlgb", "草泥马", "尼玛",
      "牛批", "牛b", "王八蛋", "去你妈的", "狗日的", "色情", "约炮",
      "md", "jb", "滚犊子", "废物", "白痴", "智障", "蠢货", "傻狗", "舔狗",
      "婊子", "贱人", "贱货", "畜生", "杂种", "狗东西", "绿帽", "他妈的",
      "奶奶的", "操你", "日你", "渣男", "人渣"
    ]
  });
  const zh = zhFilter.checkProfanity(processed);
  profaneWords.push(...zh.profaneWords);
  processed = zh.processedText ?? processed;
  return { safe: profaneWords.length === 0, filteredText: processed, profaneWords: [...new Set(profaneWords)] };
}

// 帖子表自动建表（幂等；worker 对 DB 有写权限，部署后首次调用自动创建）
let postsSchemaPromise: Promise<void> | null = null;
function ensurePostsTable(db: D1Database) {
  if (!postsSchemaPromise) {
    postsSchemaPromise = db.exec(
      "CREATE TABLE IF NOT EXISTS posts (" +
        "id INTEGER PRIMARY KEY AUTOINCREMENT, " +
        "user_id INTEGER NOT NULL, " +
        "username TEXT NOT NULL, " +
        "title TEXT NOT NULL, " +
        "content TEXT NOT NULL, " +
        "created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)"
    ).then(() => undefined).catch((e) => { postsSchemaPromise = null; throw e; });
  }
  return postsSchemaPromise;
}

let referralSchemaPromise: Promise<void> | null = null;
function ensureReferralTables(db: D1Database) {
  if (!referralSchemaPromise) {
    referralSchemaPromise = db.exec(
      "CREATE TABLE IF NOT EXISTS referral_codes (" +
        "id INTEGER PRIMARY KEY AUTOINCREMENT, " +
        "code TEXT UNIQUE NOT NULL, " +
        "owner_user_id INTEGER NOT NULL UNIQUE, " +
        "created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP); " +
      "CREATE TABLE IF NOT EXISTS referral_attributions (" +
        "invitee_user_id INTEGER PRIMARY KEY, " +
        "inviter_user_id INTEGER NOT NULL, " +
        "referral_code_id INTEGER NOT NULL, " +
        "created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP); " +
      "CREATE INDEX IF NOT EXISTS idx_referral_attributions_inviter " +
        "ON referral_attributions(inviter_user_id); " +
      "CREATE TABLE IF NOT EXISTS orange_transactions (" +
        "id INTEGER PRIMARY KEY AUTOINCREMENT, " +
        "user_id INTEGER NOT NULL, " +
        "amount INTEGER NOT NULL, " +
        "balance_after INTEGER, " +
        "transaction_type TEXT NOT NULL, " +
        "description TEXT NOT NULL, " +
        "created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP); " +
      "CREATE INDEX IF NOT EXISTS idx_orange_transactions_user " +
        "ON orange_transactions(user_id, id DESC); " +
      "CREATE TABLE IF NOT EXISTS referral_rewards (" +
        "id INTEGER PRIMARY KEY AUTOINCREMENT, " +
        "invitee_user_id INTEGER NOT NULL, " +
        "inviter_user_id INTEGER NOT NULL, " +
        "reward_type TEXT NOT NULL, " +
        "reward_date TEXT NOT NULL DEFAULT '', " +
        "amount INTEGER NOT NULL, " +
        "created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, " +
        "UNIQUE(invitee_user_id, reward_type, reward_date)); " +
      "CREATE INDEX IF NOT EXISTS idx_referral_rewards_inviter " +
        "ON referral_rewards(inviter_user_id); " +
      "CREATE TRIGGER IF NOT EXISTS apply_referral_reward " +
        "AFTER INSERT ON referral_rewards BEGIN " +
        "UPDATE users SET orange_balance = COALESCE(orange_balance, 0) + NEW.amount " +
        "WHERE id = NEW.inviter_user_id; " +
        "INSERT INTO orange_transactions " +
        "(user_id, amount, balance_after, transaction_type, description) " +
        "SELECT NEW.inviter_user_id, NEW.amount, orange_balance, NEW.reward_type, " +
          "CASE NEW.reward_type " +
            "WHEN 'registration' THEN '好友注册奖励：' || " +
              "(SELECT username FROM users WHERE id = NEW.invitee_user_id) " +
            "WHEN 'daily_checkin' THEN '好友签到奖励：' || " +
              "(SELECT username FROM users WHERE id = NEW.invitee_user_id) " +
            "ELSE '邀请奖励' END " +
        "FROM users WHERE id = NEW.inviter_user_id; END; " +
      "INSERT OR IGNORE INTO referral_rewards " +
        "(invitee_user_id, inviter_user_id, reward_type, reward_date, amount) " +
        "SELECT invitee_user_id, inviter_user_id, 'registration', '', 10 " +
        "FROM referral_attributions; " +
      "DROP TABLE IF EXISTS referral_code_aliases;"
    ).then(() => undefined).catch((e) => { referralSchemaPromise = null; throw e; });
  }
  return referralSchemaPromise;
}

function generateReferralCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const limit = Math.floor(256 / chars.length) * chars.length;
  const values = new Uint8Array(6);
  while (true) {
    let code = "";
    while (code.length < 6) {
      crypto.getRandomValues(values);
      for (const value of values) {
        if (value < limit) code += chars[value % chars.length];
        if (code.length === 6) break;
      }
    }
    if (/^(?=.*[A-Za-z])(?=.*\d)[A-Za-z0-9]{6}$/.test(code)) return code;
  }
}

function isValidReferralCode(code: string) {
  return code.length === 6 && /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z0-9]{6}$/.test(code);
}

async function getOrCreateReferralCode(db: D1Database, ownerUserId: number) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const existing = await db.prepare(
      "SELECT id, code FROM referral_codes WHERE owner_user_id = ?"
    ).bind(ownerUserId).first<{ id: number; code: string }>();
    if (existing && isValidReferralCode(existing.code)) return existing;

    const code = generateReferralCode();
    try {
      if (existing) {
        await db.prepare("UPDATE referral_codes SET code = ? WHERE owner_user_id = ?")
          .bind(code, ownerUserId).run();
      } else {
        await db.prepare(
          "INSERT INTO referral_codes (code, owner_user_id) VALUES (?, ?) " +
          "ON CONFLICT(owner_user_id) DO NOTHING"
        ).bind(code, ownerUserId).run();
      }
    } catch (error) {
      if (error instanceof Error && /UNIQUE constraint failed: referral_codes\.code/.test(error.message)) {
        continue;
      }
      throw error;
    }
  }

  const referral = await db.prepare(
    "SELECT id, code FROM referral_codes WHERE owner_user_id = ?"
  ).bind(ownerUserId).first<{ id: number; code: string }>();
  if (referral && isValidReferralCode(referral.code)) return referral;
  throw new Error("无法生成唯一的六位字母数字拉新邀请码");
}

async function findReferralByCode(db: D1Database, code: string) {
  return db.prepare(
    "SELECT rc.id, rc.owner_user_id, u.email AS owner_email, u.username AS owner_username " +
    "FROM referral_codes rc JOIN users u ON u.id = rc.owner_user_id " +
    "WHERE rc.code = ? LIMIT 1"
  ).bind(code).first<{
    id: number;
    owner_user_id: number;
    owner_email: string | null;
    owner_username: string;
  }>();
}

const allowedOrigins = new Set([
  "https://cslblog.dpdns.org",
  "https://www.cslblog.dpdns.org",
  "https://orange-community.pages.dev",
  "https://aeb.cslblog.dpdns.org",
  "https://dash.cslblog.dpdns.org",
  "https://orange-community-monitor.pages.dev"
]);

const allowedTurnstileHostnames = new Set([
  "cslblog.dpdns.org",
  "www.cslblog.dpdns.org",
  "orange-community.pages.dev"
]);

const cors = (response: Response, request: Request) => {
  const headers = new Headers(response.headers);
  const origin = request.headers.get("Origin");
  if (origin && allowedOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
  }
  headers.set("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
  headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Request-Id, X-Client-Session");
  return new Response(response.body, { status: response.status, headers });
};

// 签到/日期统一按东八区计算（避免 UTC 日期错位），与本地 backend 对齐
const todayCN = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
const isAdminRole = (role: string | null | undefined) => role === "admin" || role === "super_admin";
const isUserBanned = (user: Pick<User, "is_banned" | "banned_until">) => {
  if (Number(user.is_banned) !== 1) return false;
  if (!user.banned_until) return true;
  const expiresAt = Date.parse(user.banned_until);
  return !Number.isFinite(expiresAt) || expiresAt > Date.now();
};
const formatBeijingDateTime = (value: string) => new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false
}).format(new Date(value)).replace(/\//g, "-");

const encode = (value: string) => new TextEncoder().encode(value);

const toHex = (bytes: Uint8Array) =>
  [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

const fromHex = (value: string) =>
  new Uint8Array(value.match(/.{1,2}/g)?.map((byte) => parseInt(byte, 16)) ?? []);

const getActivityName = (path: string) => ({
  "/api/profile": "查看个人信息",
  "/api/user/referral-code": "管理拉新邀请码",
  "/api/send-code": "发送验证码",
  "/api/register": "注册账号",
  "/api/register/invite": "邀请注册",
  "/api/user/bind-email": "绑定邮箱",
  "/api/reset-password": "重置密码",
  "/api/login": "登录账号",
  "/api/checkin": "签到",
  "/api/posts": "发帖",
  "GET /api/posts": "查看帖子广场",
  "/api/admin/users": "查看用户管理",
  "/api/admin/users/update": "修改用户信息",
  "/api/admin/users/ban": "封禁用户",
  "/api/admin/users/unban": "解除用户封禁",
  "/api/admin/logs": "查看操作日志",
  "/api/admin/invites": "管理邀请码",
  "/api/user/messages": "查看系统消息",
  "/api/user/messages/read": "查看系统消息"
}[path] ?? "访问接口");

const roleLabel = (role: string) => role === "super_admin" ? "超级管理员" : role === "admin" ? "管理员" : "普通用户";

const verificationEmailHtml = (type: string, code: string) => `
<!doctype html>
<html lang="zh-CN">
  <body style="margin:0;background:#f4f7fb;color:#172033;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',Arial,sans-serif;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">
      Orange Community ${type}验证码：${code}，有效期 5 分钟。
    </div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f7fb;padding:32px 12px;">
      <tr><td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:20px;overflow:hidden;box-shadow:0 8px 28px rgba(31,55,88,.10);">
          <tr>
            <td style="padding:28px 32px;background:linear-gradient(135deg,#ff9f43,#f07832);color:#ffffff;">
              <div style="font-size:13px;letter-spacing:2px;opacity:.9;">ORANGE COMMUNITY</div>
              <div style="font-size:26px;font-weight:700;margin-top:8px;">${type}验证码</div>
            </td>
          </tr>
          <tr>
            <td style="padding:34px 32px 24px;">
              <p style="margin:0;font-size:16px;line-height:1.8;">您好，您正在进行 Orange Community ${type}操作。</p>
              <p style="margin:24px 0 10px;color:#64748b;font-size:14px;">您的验证码是</p>
              <div style="padding:18px 12px;text-align:center;background:#fff7ed;border:1px solid #fed7aa;border-radius:14px;color:#ea580c;font-size:36px;font-weight:700;letter-spacing:10px;">${code}</div>
              <p style="margin:18px 0 0;color:#64748b;font-size:14px;line-height:1.8;">验证码有效期为 <strong style="color:#172033;">5 分钟</strong>，请勿将验证码透露给他人。</p>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 32px 28px;border-top:1px solid #eef2f7;color:#94a3b8;font-size:12px;line-height:1.8;">
              如果您没有请求此验证码，请忽略这封邮件。<br>
              这是一封系统邮件，请勿直接回复。
            </td>
          </tr>
        </table>
        <p style="margin:18px 0 0;color:#94a3b8;font-size:12px;">© Orange Community</p>
      </td></tr>
    </table>
  </body>
</html>`;

// ============================================================
// 常量
// ============================================================
const CODE_TTL_MS = 5 * 60_000;          // 验证码 5 分钟有效
const SEND_CODE_COOLDOWN_MS = 60_000;    // 同一邮箱 60 秒内仅可发送一次
const CODE_MAX_ATTEMPTS = 5;             // 验证码最多尝试 5 次
const LOGIN_MAX_FAILURES = 5;             // 同一账号 + IP 在窗口内最多失败 5 次
const LOGIN_WINDOW_MS = 15 * 60_000;      // 失败计数窗口 15 分钟
const LOGIN_LOCK_MS = 15 * 60_000;        // 触发后锁定 15 分钟
// 统一提示：不区分"账号不存在 / 密码错误"，避免被用来枚举站内账号
const LOGIN_FAILED_MESSAGE = "账号或密码错误";
const LOGIN_CODE_FAILED_MESSAGE = "邮箱或验证码错误";
const LOGIN_LOCKED_MESSAGE = "登录失败次数过多，请 15 分钟后再试";
// 账号不存在时也跑一次同样代价的哈希校验，避免通过响应耗时判断账号是否存在
const DUMMY_PASSWORD_HASH =
  "pbkdf2:sha256:100000$000102030405060708090a0b0c0d0e0f$" +
  "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
const WEAK_PASSWORD_REMINDER =
  "你的密码不符合当前安全规则（至少 8 位，且同时包含大写字母、小写字母和数字）。建议尽快重置密码。此提醒不会限制账号使用。";
const TOKEN_TTL_HOURS = 24 * 7;          // token 7 天有效
const GITHUB_REDIRECT_URI = "https://api.cslblog.dpdns.org/api/auth/github/callback";
const CPOAUTH_REDIRECT_URI = "https://api.cslblog.dpdns.org/api/auth/cpoauth/callback";
const CPOAUTH_AUTHORIZE_URL = "https://www.cpoauth.com/oauth/authorize";

// ============================================================
// JWT（HS256，无状态），与本地 backend 算法一致
// ============================================================
function b64url(bytes: Uint8Array) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlToBytes(s: string) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function hmacSign(secret: string, data: string) {
  const key = await crypto.subtle.importKey(
    "raw", encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encode(data)));
}

function timingSafeStringEqual(left: string, right: string) {
  const leftBytes = encode(left);
  const rightBytes = encode(right);
  if (leftBytes.length !== rightBytes.length) return false;
  let difference = 0;
  for (let index = 0; index < leftBytes.length; index++) {
    difference |= leftBytes[index] ^ rightBytes[index];
  }
  return difference === 0;
}

async function createToken(secret: string, email: string, username: string, role: string, ttlHours = TOKEN_TTL_HOURS) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payload = b64url(encode(JSON.stringify({
    email, username, role, iat: now, exp: now + ttlHours * 3600
  })));
  const signingInput = `${header}.${payload}`;
  const sig = b64url(await hmacSign(secret, signingInput));
  return `${signingInput}.${sig}`;
}

async function verifyToken(secret: string, token: string) {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, payload, sig] = parts;
    const signingInput = `${header}.${payload}`;
    const expected = b64url(await hmacSign(secret, signingInput));
    if (!timingSafeStringEqual(expected, sig)) return null;
    const parsed = JSON.parse(new TextDecoder().decode(b64urlToBytes(payload))) as {
      email: string; username: string; role: string; exp: number;
    };
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function getAuth(request: Request, env: Env) {
  const auth = request.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return null;
  return await verifyToken(env.SECRET_KEY, auth.slice(7).trim());
}

// ============================================================
// GitHub OAuth：签名 state + 换取 token + 获取用户信息
// ============================================================
async function githubState(secret: string, payload: { mode: string; bindEmail?: string; bindUserId?: number }) {
  const exp = Math.floor(Date.now() / 1000) + 600; // 10 分钟内有效
  const data = b64url(encode(JSON.stringify({ ...payload, exp })));
  const sig = b64url(await hmacSign(secret, data));
  return `${data}.${sig}`;
}

async function verifyGithubState(secret: string, state: string) {
  try {
    const parts = state.split(".");
    if (parts.length !== 2) return null;
    const expected = b64url(await hmacSign(secret, parts[0]));
    if (!timingSafeStringEqual(expected, parts[1])) return null;
    const parsed = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[0]))) as {
      mode: string; bindEmail?: string; bindUserId?: number; exp: number;
    };
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function githubExchangeCode(clientId: string, clientSecret: string, code: string, redirectUri: string) {
  const res = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri })
  });
  const data = (await res.json()) as { access_token?: string; error?: string };
  if (!data.access_token) throw new Error(data.error ?? "github no access_token");
  return data.access_token;
}

async function githubUser(accessToken: string) {
  const res = await fetch("https://api.github.com/user", {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "orange-community"
    }
  });
  const u = (await res.json()) as { id: number; login: string; email?: string | null };
  return u;
}

async function cpoauthExchangeCode(clientId: string, clientSecret: string, code: string, redirectUri: string) {
  const res = await fetch("https://www.cpoauth.com/api/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: clientId, client_secret: clientSecret })
  });
  const data = (await res.json()) as { access_token?: string; error?: string };
  if (!data.access_token) throw new Error(data.error ?? "cpoauth no access_token");
  return data.access_token;
}

async function cpoauthUser(accessToken: string) {
  const res = await fetch("https://www.cpoauth.com/api/oauth/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" }
  });
  const u = (await res.json()) as { sub?: string; username?: string; display_name?: string };
  return u;
}

// ============================================================
// 密码哈希：与本地 backend 一致 pbkdf2:sha256:100000$saltHex$keyHex
// ============================================================
async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 100_000, hash: "SHA-256" },
    key,
    256
  );
  return `pbkdf2:sha256:100000$${toHex(salt)}$${toHex(new Uint8Array(bits))}`;
}

// ---- 登录失败限流（D1，按 账号+IP 计次）----
function clientIp(request: Request) {
  return (
    request.headers.get("CF-Connecting-IP") ||
    (request.headers.get("X-Forwarded-For") || "").split(",")[0].trim() ||
    "unknown"
  );
}

async function ensureLoginAttemptsTable(db: D1Database) {
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS login_attempts (" +
        "identifier TEXT NOT NULL, ip TEXT NOT NULL, failures INTEGER NOT NULL DEFAULT 0, " +
        "first_failure_at TEXT NOT NULL, locked_until TEXT, PRIMARY KEY (identifier, ip))"
    )
    .run();
}

async function loginLockMinutes(db: D1Database, identifier: string, ip: string) {
  const row = await db
    .prepare("SELECT locked_until FROM login_attempts WHERE identifier = ? AND ip = ?")
    .bind(identifier, ip)
    .first<{ locked_until: string | null }>();
  if (!row?.locked_until) return 0;
  const until = Date.parse(row.locked_until);
  if (!Number.isFinite(until) || until <= Date.now()) return 0;
  return Math.max(1, Math.ceil((until - Date.now()) / 60_000));
}

async function recordLoginFailure(db: D1Database, identifier: string, ip: string) {
  const now = Date.now();
  const row = await db
    .prepare("SELECT failures, first_failure_at FROM login_attempts WHERE identifier = ? AND ip = ?")
    .bind(identifier, ip)
    .first<{ failures: number; first_failure_at: string }>();
  const firstAt = row?.first_failure_at ? Date.parse(row.first_failure_at) : NaN;
  const inWindow = Number.isFinite(firstAt) && now - firstAt < LOGIN_WINDOW_MS;
  const failures = (inWindow ? Number(row?.failures ?? 0) : 0) + 1;
  const firstFailureAt = inWindow ? new Date(firstAt).toISOString() : new Date(now).toISOString();
  const lockedUntil = failures >= LOGIN_MAX_FAILURES ? new Date(now + LOGIN_LOCK_MS).toISOString() : null;
  await db
    .prepare(
      "INSERT INTO login_attempts (identifier, ip, failures, first_failure_at, locked_until) " +
        "VALUES (?, ?, ?, ?, ?) " +
        "ON CONFLICT(identifier, ip) DO UPDATE SET failures = excluded.failures, " +
        "first_failure_at = excluded.first_failure_at, locked_until = excluded.locked_until"
    )
    .bind(identifier, ip, failures, firstFailureAt, lockedUntil)
    .run();
}

async function clearLoginFailures(db: D1Database, identifier: string, ip: string) {
  await db.prepare("DELETE FROM login_attempts WHERE identifier = ? AND ip = ?").bind(identifier, ip).run();
}

async function verifyPassword(stored: string, password: string) {
  if (stored.startsWith("scrypt:")) {
    const [parameters, salt, expected] = stored.split("$");
    const [, n, r, p] = parameters.split(":");
    const derived = await scrypt(encode(password), encode(salt), Number(n), Number(r), Number(p), 64);
    return toHex(derived) === expected;
  }

  if (stored.startsWith("pbkdf2:sha256:")) {
    const [parameters, saltHex, expected] = stored.split("$");
    const iterations = Number(parameters.split(":")[2]);
    const key = await crypto.subtle.importKey("raw", encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: fromHex(saltHex), iterations, hash: "SHA-256" },
      key,
      256
    );
    return toHex(new Uint8Array(bits)) === expected;
  }

  return false;
}

// ============================================================
// Turnstile
// ============================================================
async function verifyTurnstile(
  token: string | undefined,
  expectedAction: "login" | "register" | "reset",
  request: Request,
  env: Env,
  db: D1Database
) {
  const logResult = async (passed: boolean, hostname: string | null = null) => {
    await db.prepare(
      "INSERT INTO turnstile_verification_logs (action, passed, hostname) VALUES (?, ?, ?)"
    ).bind(expectedAction, passed ? 1 : 0, hostname).run();
    return passed;
  };

  if (!token || token.length > 2048 || !env.CF_TURNSTILE_SECRET_KEY) {
    return logResult(false);
  }
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ secret: env.CF_TURNSTILE_SECRET_KEY, response: token })
  });
  if (!response.ok) return logResult(false);
  const result = await response.json<{
    success?: boolean;
    action?: string;
    hostname?: string;
  }>();
  const origin = request.headers.get("Origin");
  const expectedHostname = origin ? new URL(origin).hostname : "";
  const passed = result.success === true
    && result.action === expectedAction
    && allowedTurnstileHostnames.has(result.hostname ?? "")
    && result.hostname === expectedHostname;
  return logResult(passed, result.hostname ?? null);
}

// ============================================================
// 用户 / 验证码 / 活动日志
// ============================================================
async function getUserByEmail(db: D1Database, email: string) {
  return db.prepare(
    "SELECT id, email, username, password, orange_balance, last_sign_in_date, role, is_banned, ban_reason, ban_duration_days, banned_until, github_id, github_username, cpoauth_id, cpoauth_username FROM users WHERE email = ?"
  ).bind(email).first<User>();
}

async function getUserByIdentifier(db: D1Database, identifier: string) {
  const userByEmail = await getUserByEmail(db, identifier);
  if (userByEmail) return userByEmail;
  return db.prepare(
    "SELECT id, email, username, password, orange_balance, last_sign_in_date, role " +
    "FROM users WHERE username = ?"
  ).bind(identifier).first<User>();
}

async function getUserById(db: D1Database, id: number) {
  return db.prepare(
    "SELECT id, email, username, password, orange_balance, last_sign_in_date, role, github_id, github_username, cpoauth_id, cpoauth_username FROM users WHERE id = ?"
  ).bind(id).first<User>();
}

async function getUserByUsername(db: D1Database, username: string) {
  return db.prepare(
    "SELECT id, email, username, password, orange_balance, last_sign_in_date, role, is_banned, ban_reason, ban_duration_days, banned_until, github_id, github_username, cpoauth_id, cpoauth_username FROM users WHERE username = ?"
  ).bind(username).first<User>();
}

// 邀请注册的无邮箱用户 token 里 email 为空，需按用户名识别
async function getUserByAuth(db: D1Database, auth: { email: string; username: string }) {
  if (auth.email) return getUserByEmail(db, auth.email);
  return getUserByUsername(db, auth.username);
}

function isProtectedUser(user: { email: string; username: string }, env: Env) {
  return user.email === env.ORANGE_PROTECTED_ADMIN_EMAIL ||
    user.username === env.ORANGE_PROTECTED_ADMIN_USERNAME;
}

async function validateCode(db: D1Database, email: string, code: string) {
  // 错误次数绑定到邮箱最新一条有效验证码，而不是用户提交的验证码文本。
  const row = await db.prepare(
    "SELECT id, code, attempts FROM codes WHERE email = ? AND is_used = 0 AND expires_at > ? " +
    "ORDER BY id DESC LIMIT 1"
  ).bind(email, new Date().toISOString()).first<{ id: number; code: string; attempts: number }>();
  if (!row) {
    return null;
  }
  if ((row.attempts ?? 0) >= CODE_MAX_ATTEMPTS) return null;
  if (row.code !== code) {
    await db.prepare(
      "UPDATE codes SET attempts = COALESCE(attempts, 0) + 1 " +
      "WHERE id = ? AND is_used = 0 AND expires_at > ? AND COALESCE(attempts, 0) < ?"
    ).bind(row.id, new Date().toISOString(), CODE_MAX_ATTEMPTS).run();
    return null;
  }
  return row;
}

function isStrongPassword(password: string) {
  return password.length >= 8 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /\d/.test(password);
}

function validateRegistrationInput(username: string, password: string) {
  if (!username) return "用户名不能为空";
  if (Array.from(username).length > 20) return "用户名不能超过 20 个字符";
  if (!isStrongPassword(password)) {
    return "密码至少 8 位，并同时包含大写字母、小写字母和数字";
  }
  return null;
}

async function recordActivity(
  db: D1Database,
  request: Request,
  response: Response,
  body: Record<string, unknown>,
  env: Env
) {
  const url = new URL(request.url);
  if (
    request.method === "OPTIONS" ||
    !url.pathname.startsWith("/api/") ||
    url.pathname === "/api/health"
  ) return;

  // 注意：getAuth 是异步的，漏 await 会让 actor 永远解析不出来（日志里全变成“未登录”）
  const tokenPayload = await getAuth(request, env) as { email: string } | null;
  const actorIdentifier = String(
    tokenPayload?.email
    ?? body.email ?? body.admin_email ?? body.account ?? url.searchParams.get("email") ?? ""
  ) || null;
  const actor = actorIdentifier ? await getUserByIdentifier(db, actorIdentifier) : null;
  let actionDetail = `${request.method} ${url.pathname}`;
  if (url.pathname === "/api/login") {
    actionDetail = body.method === "code" ? "使用邮箱验证码登录" : "使用账号密码登录";
  } else if (url.pathname === "/api/send-code") {
    actionDetail = body.type === "login" ? "发送登录验证码" : "发送注册验证码";
  } else if (url.pathname === "/api/register") {
    actionDetail = `注册账号 ${String(body.username ?? body.email ?? "新用户")}`;
  } else if (url.pathname === "/api/checkin") {
    actionDetail = response.status === 200 ? "签到成功，获得 5 个橙子" : "尝试签到";
  } else if (url.pathname === "/api/profile") {
    actionDetail = "查看个人信息和签到数据";
  } else if (url.pathname === "/api/user/referral-code") {
    actionDetail = response.status === 201 ? "创建拉新邀请码" : "获取拉新邀请码";
  } else if (url.pathname === "/api/admin/users") {
    actionDetail = "查看用户列表";
  } else if (url.pathname === "/api/admin/logs") {
    actionDetail = "查看最近 100 条操作日志";
  } else if (url.pathname === "/api/admin/users/update") {
    const targetId = Number(body.id);
    const audit = Number.isInteger(targetId)
      ? await db.prepare(
        "SELECT old_balance, new_balance, old_role, new_role, target_username " +
        "FROM admin_audit_logs WHERE admin_email = ? AND target_user_id = ? " +
        "ORDER BY id DESC LIMIT 1"
      ).bind(actor?.email ?? actorIdentifier, targetId).first<{
        old_balance: number;
        new_balance: number;
        old_role: string;
        new_role: string;
        target_username: string | null;
      }>()
      : null;
    actionDetail = audit
      ? `修改用户 ${audit.target_username ?? targetId}：橙子数量 ${audit.old_balance} → ${audit.new_balance}，角色 ${roleLabel(audit.old_role)} → ${roleLabel(audit.new_role)}`
      : `提交用户修改：橙子数量 ${String(body.orange_balance ?? "未提供")}，角色 ${roleLabel(String(body.role ?? ""))}`;
  } else if (url.pathname === "/api/admin/users/ban") {
    const targetId = Number(body.id);
    const target = Number.isInteger(targetId)
      ? await db.prepare("SELECT username FROM users WHERE id = ?").bind(targetId).first<{ username: string }>()
      : null;
    const duration = body.duration_days ? `临时封禁 ${String(body.duration_days)} 天` : "永久封禁";
    actionDetail = response.status === 200
      ? `封禁用户 ${target?.username ?? targetId}（${duration}）；原因：${String(body.reason ?? "")}`
      : `尝试封禁用户 ${target?.username ?? targetId}`;
  } else if (url.pathname === "/api/admin/users/unban") {
    const targetId = Number(body.id);
    const target = Number.isInteger(targetId)
      ? await db.prepare("SELECT username FROM users WHERE id = ?").bind(targetId).first<{ username: string }>()
      : null;
    actionDetail = response.status === 200
      ? `解除用户 ${target?.username ?? targetId} 的封禁`
      : `尝试解除用户 ${target?.username ?? targetId} 的封禁`;
  } else if (url.pathname === "/api/register/invite") {
    actionDetail = `邀请注册账号 ${String(body.username ?? "新用户")}`;
  } else if (url.pathname === "/api/user/bind-email") {
    actionDetail = response.status === 200 ? `绑定邮箱 ${String(body.email ?? "")}` : "尝试绑定邮箱";
  } else if (url.pathname === "/api/reset-password") {
    actionDetail = response.status === 200 ? "重置密码成功" : "尝试重置密码";
  } else if (url.pathname === "/api/admin/invites") {
    actionDetail = request.method === "POST" ? "生成邀请码" : "查看邀请码列表";
  }
  await db.prepare(
    "INSERT INTO activity_logs " +
    "(actor_email, actor_username, action, action_detail, method, path, status) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).bind(
    actor?.email ?? actorIdentifier,
    actor?.username ?? null,
    getActivityName(url.pathname),
    actionDetail,
    request.method,
    url.pathname,
    response.status
  ).run();
}

// ============================================================
// 路由
// ============================================================
// ============================================================
// 看板实时状态：dash.cslblog.dpdns.org 打开时直接调用，数据现取现用
// ============================================================
const DASHBOARD_DOMAINS = [
  "orange-community.pages.dev",
  "cslblog.dpdns.org",
  "www.cslblog.dpdns.org",
  "orange-community-monitor.pages.dev",
  "dash.cslblog.dpdns.org"
];

async function countRows(env: Env, table: string) {
  try {
    const row = await env.DB.prepare(`SELECT COUNT(*) AS c FROM ${table}`).first<{ c: number }>();
    return Number(row?.c ?? 0);
  } catch (error) {
    console.error(`Dashboard D1 count failed for ${table}:`, error);
    return null;
  }
}

async function probeUrl(url: string) {
  try {
    const response = await fetch(url, {
      method: "HEAD",
      redirect: "follow",
      signal: AbortSignal.timeout(5_000)
    });
    return {
      status: response.ok ? "OK" : "WARN",
      detail: response.ok
        ? `HTTPS 访问成功，服务器返回 HTTP ${response.status}`
        : `HTTPS 请求已到达，但服务器返回 HTTP ${response.status}`
    };
  } catch (error) {
    const reason = error instanceof Error ? error.name : "NetworkError";
    console.error(`Dashboard probe failed for ${new URL(url).hostname}:`, error);
    return { status: "WARN", detail: `探测失败（${reason}）` };
  }
}

async function buildDashboardStatus(env: Env) {
  const [users, checkins, invites, verifications, posts, messages, ...domainChecks] = await Promise.all([
    countRows(env, "users"),
    countRows(env, "checkin_records"),
    countRows(env, "invite_codes"),
    countRows(env, "turnstile_verification_logs"),
    countRows(env, "posts"),
    countRows(env, "user_messages"),
    ...DASHBOARD_DOMAINS.map((domain) => probeUrl(`https://${domain}`))
  ]);
  const apiHealth = { status: "OK", detail: "状态查询已成功处理，Worker 正在运行。" };

  let passed: number | null = null;
  let failed: number | null = null;
  try {
    const row = await env.DB.prepare(
      "SELECT SUM(CASE WHEN passed = 1 THEN 1 ELSE 0 END) AS passed, " +
      "SUM(CASE WHEN passed = 0 THEN 1 ELSE 0 END) AS failed " +
      "FROM turnstile_verification_logs WHERE created_at >= datetime('now', '-24 hours')"
    ).first<{ passed: number; failed: number }>();
    passed = Number(row?.passed ?? 0);
    failed = Number(row?.failed ?? 0);
  } catch (error) {
    console.error("Dashboard Turnstile aggregation failed:", error);
  }
  const total = passed === null || failed === null ? null : passed + failed;
  const passRate = total === null
    ? "无法获取"
    : total === 0
      ? "暂无数据"
      : `${Math.round(((passed ?? 0) / total) * 100)}%`;

  // 先查 GitHub API；不可用时回退到公开提交 Atom feed。
  let gitHead = "N/A";
  let gitHeadError = "无法获取 Git 提交号";
  try {
    const res = await fetch("https://api.github.com/repos/orange838/orange-community/commits/main", {
      headers: {
        "User-Agent": "orange-community-monitor",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28"
      },
      signal: AbortSignal.timeout(5000)
    });
    if (!res.ok) throw new Error(`GitHub API HTTP ${res.status}`);
    const data = await res.json() as { sha?: string };
    gitHead = String(data.sha ?? "").slice(0, 7);
    if (!gitHead) throw new Error("GitHub API 响应中没有提交 SHA");
  } catch (error) {
    gitHeadError = error instanceof Error ? error.message : String(error);
    console.error("Dashboard GitHub API commit lookup failed:", error);
    try {
      const res = await fetch("https://github.com/orange838/orange-community/commits/main.atom", {
        headers: {
          "User-Agent": "orange-community-monitor",
          "Accept": "application/atom+xml"
        },
        signal: AbortSignal.timeout(5000)
      });
      if (!res.ok) throw new Error(`GitHub Atom feed HTTP ${res.status}`);
      const feed = await res.text();
      const match = feed.match(/<id>tag:github\.com,2008:Grit::Commit\/([0-9a-f]{40})<\/id>/i);
      if (!match) throw new Error("GitHub Atom feed 中没有提交 SHA");
      gitHead = match[1].slice(0, 7);
    } catch (fallbackError) {
      gitHeadError += `；Atom 备用源失败：${fallbackError instanceof Error ? fallbackError.message : String(fallbackError)}`;
      console.error("Dashboard GitHub Atom feed commit lookup failed:", fallbackError);
    }
  }

  const pageDomains = DASHBOARD_DOMAINS.map((domain, index) => ({
    name: domain,
    value: domainChecks[index].detail
  }));
  const pagesStatus = domainChecks.every((check) => check.status === "OK") ? "OK" : "WARN";
  const httpsDetail = [
    ...DASHBOARD_DOMAINS.map((domain, index) =>
      `${domain}：${domainChecks[index].detail}`
    )
  ].join("\n");
  const d1Counts = [users, checkins, invites, verifications, posts, messages];
  const d1Status = d1Counts.every((count) => count !== null) ? "OK" : "WARN";
  const cloudflareStatus = apiHealth.status === "OK" && d1Status === "OK" ? "OK" : "WARN";
  const d1Value = (count: number | null) => count === null ? "无法获取" : String(count);
  const turnstileStatus = passed === null || failed === null || verifications === null ? "WARN" : "OK";
  return {
    generatedAt: new Date().toISOString(),
    source: "worker-live",
    summary: {
      pages: { status: pagesStatus, domain: `${DASHBOARD_DOMAINS.length} 个站点域名已逐一检查` },
      worker: { status: apiHealth.status, route: "GET /api/status 本次请求成功，Worker 正在运行" },
      d1: { status: d1Status, databaseName: "orange-community" },
      https: {
        status: pagesStatus,
        domains: pagesStatus === "OK"
          ? `${DASHBOARD_DOMAINS.length} 个站点均可通过 HTTPS 访问`
          : "存在访问异常，请查看下方域名检查结果"
      },
      api: { status: apiHealth.status, endpoint: "GET /api/status 本次请求成功返回" },
      deploy: { status: gitHead === "N/A" ? "WARN" : "OK", branch: "main" },
      turnstile: { status: turnstileStatus, passRate }
    },
    resources: [
      {
        name: "网站与监控站点",
        type: "Pages 托管与自定义域名",
        status: pagesStatus,
        detail: `社区网站 Pages 项目：orange-community\n监控范围内共检查 ${DASHBOARD_DOMAINS.length} 个站点地址，逐项结果见“网站 HTTPS 连接”。\n${DASHBOARD_DOMAINS.map((domain) => `• ${domain}`).join("\n")}`
      },
      { name: "网站后端接口", type: "Cloudflare Worker", status: apiHealth.status, detail: apiHealth.detail },
      { name: "社区数据库", type: "D1 数据库", status: d1Status, detail: d1Status === "OK" ? `数据库：orange-community\n数据表：8 张\n注册用户：${users} 位\n帖子：${posts} 条\n站内消息：${messages} 条` : "部分数据库统计读取失败，请查看下方 D1 数据库明细。" },
      { name: "网站 HTTPS 连接", type: "域名加密连接检查", status: pagesStatus, detail: httpsDetail },
      {
        name: "Cloudflare 资源接入",
        type: "Worker 与 D1 连接",
        status: cloudflareStatus,
        detail: cloudflareStatus === "OK"
          ? "Worker 已正常响应，且监控已成功读取 D1 数据库。此项检查资源连接，不代表 Cloudflare 控制台登录状态。"
          : "Worker 或 D1 数据库检查未通过，请查看对应项目详情。"
      },
      { name: "最新代码版本", type: "main 分支", status: gitHead === "N/A" ? "WARN" : "OK", detail: gitHead === "N/A" ? gitHeadError : `Git 提交：${gitHead}` },
      { name: "Turnstile", type: "Security", status: turnstileStatus, detail: passed === null || failed === null ? "最近 24 小时统计无法获取" : `${passed} passed / ${failed} failed (24h)` }
    ],
    domains: pageDomains,
    d1Details: [
      { name: "Database name", value: "orange-community" },
      { name: "Tables", value: "8" },
      { name: "Users", value: d1Value(users) },
      { name: "Check-ins", value: d1Value(checkins) },
      { name: "Invite codes", value: d1Value(invites) },
      { name: "Turnstile records", value: d1Value(verifications) },
      { name: "Posts", value: d1Value(posts) },
      { name: "Messages", value: d1Value(messages) }
    ],
    deployments: [
      { name: "Project", value: "orange-community" },
      { name: "Branch", value: "main" },
      { name: "Git head", value: gitHead === "N/A" ? gitHeadError : gitHead }
    ],
    turnstile: [
      { name: "Passed", value: d1Value(passed) },
      { name: "Failed", value: d1Value(failed) },
      { name: "Total", value: d1Value(total) },
      { name: "Pass rate", value: passRate }
    ]
  };
}

// ============================================================
// OAuth 2.0 授权登录（任意已登录用户均可创建自己的应用）
//   - 回调地址允许任意 https（按需求选 B），但授权时必须与登记值完全一致
//   - 授权码 code 5 分钟有效、一次性；access_token 30 天有效
// ============================================================
function randHex(bytes: number): string {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)));
}
async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encode(text));
  return toHex(new Uint8Array(digest));
}
const clampStr = (value: unknown, max: number) => String(value ?? "").slice(0, max);
let clientLogsTableReady = false;
async function ensureClientLogsTable(db: D1Database) {
  if (clientLogsTableReady) return;
  await db.prepare(
    "CREATE TABLE IF NOT EXISTS client_logs (" +
    "id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, " +
    "kind TEXT NOT NULL, level TEXT, message TEXT, detail TEXT, url TEXT, method TEXT, " +
    "status INTEGER, rid TEXT, session TEXT, ua TEXT, country TEXT, ip_hash TEXT, " +
    "user_email TEXT, referer TEXT)"
  ).run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_client_logs_created ON client_logs (id DESC)").run();
  clientLogsTableReady = true;
}
async function ensureOAuthTables(db: D1Database) {
  await db.batch([
    db.prepare(
      "CREATE TABLE IF NOT EXISTS oauth_apps (id INTEGER PRIMARY KEY AUTOINCREMENT, " +
      "owner_id INTEGER NOT NULL, name TEXT NOT NULL, client_id TEXT UNIQUE NOT NULL, " +
      "secret_hash TEXT NOT NULL, redirect_uris TEXT NOT NULL, scope TEXT DEFAULT 'basic', " +
      "created_at TEXT NOT NULL, status TEXT DEFAULT 'active')"
    ),
    db.prepare(
      "CREATE TABLE IF NOT EXISTS oauth_codes (code TEXT PRIMARY KEY, client_id TEXT NOT NULL, " +
      "user_id INTEGER NOT NULL, redirect_uri TEXT NOT NULL, scope TEXT, " +
      "expires_at INTEGER NOT NULL, used INTEGER DEFAULT 0, created_at TEXT NOT NULL)"
    ),
    db.prepare(
      "CREATE TABLE IF NOT EXISTS oauth_tokens (token_hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, " +
      "user_id INTEGER NOT NULL, scope TEXT, expires_at INTEGER NOT NULL, created_at TEXT NOT NULL)"
    )
  ]);
}
type OAuthAppRow = {
  id: number; owner_id: number; name: string; client_id: string; secret_hash: string;
  redirect_uris: string; scope: string; created_at: string; status: string;
};
function parseRedirects(raw: string): string[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}
function normalizeRedirects(input: unknown): { list: string[]; error?: string } {
  const arr = Array.isArray(input)
    ? input
    : typeof input === "string" ? input.split("\n") : [];
  const list: string[] = [];
  for (const item of arr) {
    const uri = String(item ?? "").trim();
    if (!uri) continue;
    if (!/^https:\/\/[^\s]+$/.test(uri)) return { list: [], error: `回调地址必须以 https:// 开头：${uri}` };
    if (uri.length > 300) return { list: [], error: "回调地址过长" };
    try {
      const u = new URL(uri);
      if (!u.hostname) return { list: [], error: `回调地址无效：${uri}` };
    } catch {
      return { list: [], error: `回调地址无效：${uri}` };
    }
    if (!list.includes(uri)) list.push(uri);
  }
  if (!list.length) return { list: [], error: "至少填写一个回调地址" };
  if (list.length > 5) return { list: [], error: "回调地址最多 5 个" };
  return { list };
}
// ---------- OAuth 权限范围（scope）----------
// profile 必带（登录要拿到用户名），email / role 由应用创建者勾选
const SCOPE_CATALOG: Record<string, { label: string; desc: string }> = {
  profile: { label: "用户名与用户 ID", desc: "用于在第三方站点显示你是谁" },
  email: { label: "绑定的邮箱", desc: "仅在你已绑定邮箱时返回该邮箱" },
  role: { label: "在本站的角色", desc: "user / admin 这类身份标记" }
};
const SCOPE_KEYS = Object.keys(SCOPE_CATALOG);

function parseScopes(raw: unknown): string[] {
  let arr: string[] = [];
  if (Array.isArray(raw)) arr = raw.map((x) => String(x));
  else if (typeof raw === "string") {
    const text = raw.trim();
    if (!text) arr = [];
    else {
      try {
        const v = JSON.parse(text);
        arr = Array.isArray(v) ? v.map((x) => String(x)) : text.split(/[,\s]+/);
      } catch {
        arr = text.split(/[,\s]+/);
      }
    }
  }
  const picked = arr.map((s) => s.trim()).filter((s) => SCOPE_KEYS.includes(s));
  const uniq = [...new Set(picked)];
  return uniq.includes("profile") ? uniq : ["profile", ...uniq];
}

function scopeNames(raw: unknown): string[] {
  return parseScopes(raw);
}

function buildRedirect(base: string, params: Record<string, string>): string {
  const u = new URL(base);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) u.searchParams.set(k, v);
  return u.toString();
}

async function handle(request: Request, env: Env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204 });
  const url = new URL(request.url);
  const body = request.method === "POST"
    ? await request.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>)
    : {};

  if (url.pathname === "/api/health" && request.method === "GET") {
    return json({ ok: true, runtime: "cloudflare-worker" });
  }

  // -------- client-log（前端异常/请求失败上报；公开写入，按 IP 限流）--------
  if (url.pathname === "/api/client-log" && request.method === "POST") {
    await ensureClientLogsTable(env.DB);
    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
    const ipHash = (await sha256Hex(ip)).slice(0, 16);
    const recent = await env.DB.prepare(
      "SELECT COUNT(*) AS c FROM client_logs WHERE ip_hash = ? AND created_at >= datetime('now', '-1 minutes')"
    ).bind(ipHash).first<{ c: number }>();
    if ((recent?.c ?? 0) >= 20) return json({ ok: false, error: "too many reports" }, 429);

    const kindRaw = String(body.kind ?? "unknown");
    const kind = ["fetch_error", "http_error", "js_error", "promise_error", "turnstile_error", "manual"].includes(kindRaw)
      ? kindRaw
      : "unknown";
    const statusNum = Number(body.status);
    const cf = (request as unknown as { cf?: { country?: string } }).cf;
    const rid = String(request.headers.get("X-Request-Id") ?? body.rid ?? "").slice(0, 64) || null;
    await env.DB.prepare(
      "INSERT INTO client_logs " +
      "(kind, level, message, detail, url, method, status, rid, session, ua, country, ip_hash, user_email, referer) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(
      kind,
      clampStr(body.level, 16),
      clampStr(body.message, 500),
      clampStr(body.detail, 1500),
      clampStr(body.url, 300),
      clampStr(body.method ?? request.method, 10),
      Number.isFinite(statusNum) ? statusNum : null,
      rid,
      clampStr(body.session, 64),
      clampStr(request.headers.get("User-Agent") ?? body.ua, 200),
      clampStr(cf?.country, 8),
      ipHash,
      clampStr(body.user_email, 120),
      clampStr(request.headers.get("Referer") ?? body.referer, 300)
    ).run();
    return json({ ok: true, rid });
  }

  // -------- client-logs（管理员查看前端上报）--------
  if (url.pathname === "/api/admin/client-logs" && request.method === "GET") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const admin = await getUserByAuth(env.DB, auth);
    if (!admin || !isAdminRole(admin.role)) return json({ error: "无权限" }, 403);
    await ensureClientLogsTable(env.DB);
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 100, 1), 300);
    const kind = url.searchParams.get("kind");
    const sql = kind
      ? "SELECT id, created_at, kind, level, message, detail, url, method, status, rid, session, ua, country, user_email FROM client_logs WHERE kind = ? ORDER BY id DESC LIMIT ?"
      : "SELECT id, created_at, kind, level, message, detail, url, method, status, rid, session, ua, country, user_email FROM client_logs ORDER BY id DESC LIMIT ?";
    const stmt = kind ? env.DB.prepare(sql).bind(kind, limit) : env.DB.prepare(sql).bind(limit);
    const rows = await stmt.all();
    return json({ logs: rows.results });
  }

  // 监控看板实时状态
  if (url.pathname === "/api/status" && request.method === "GET") {
    return json(await buildDashboardStatus(env));
  }

  // -------- profile（Bearer token）--------
  if (url.pathname === "/api/profile" && request.method === "GET") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const user = await getUserByAuth(env.DB, auth);
    if (!user) return json({ error: "用户不存在" }, 404);
    await ensureReferralTables(env.DB);
    const referral = await env.DB.prepare(
      "SELECT code FROM referral_codes WHERE owner_user_id = ?"
    ).bind(user.id).first<{ code: string }>();
    const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM checkin_records WHERE user_id = ?")
      .bind(user.id).first<{ count: number }>();
    return json({
      email: user.email ?? null,
      has_email: !!user.email,
      username: user.username,
      orange_balance: user.orange_balance ?? 0,
      last_sign_in_date: user.last_sign_in_date,
      sign_in_count: Number(count?.count ?? 0),
      has_checked_in_today: user.last_sign_in_date === todayCN(),
      role: user.role ?? "user",
      github_username: user.github_username ?? null,
      cpoauth_username: user.cpoauth_username ?? null,
      referral_code: referral?.code ?? null
    });
  }

  if (url.pathname === "/api/user/referral-code" && request.method === "POST") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const user = await getUserByAuth(env.DB, auth);
    if (!user) return json({ error: "用户不存在" }, 404);
    await ensureReferralTables(env.DB);

    const hadCode = await env.DB.prepare(
      "SELECT code FROM referral_codes WHERE owner_user_id = ?"
    ).bind(user.id).first<{ code: string }>();
    try {
      const referral = await getOrCreateReferralCode(env.DB, user.id);
      return json({ code: referral.code }, hadCode?.code === referral.code ? 200 : 201);
    } catch (error) {
      console.error("Failed to create six-digit referral code", error);
      return json({ error: "邀请码创建失败，请稍后重试" }, 500);
    }
  }

  if (url.pathname === "/api/user/orange-transactions" && request.method === "GET") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const user = await getUserByAuth(env.DB, auth);
    if (!user) return json({ error: "用户不存在" }, 404);
    await ensureReferralTables(env.DB);
    const rows = await env.DB.prepare(
      "SELECT id, amount, balance_after, transaction_type, description, created_at " +
      "FROM orange_transactions WHERE user_id = ? ORDER BY id DESC LIMIT 100"
    ).bind(user.id).all();
    return json({ transactions: rows.results });
  }

  if (url.pathname === "/api/referral-code/validate" && request.method === "POST") {
    const referralCode = String(body.referral_code ?? "").trim();
    if (!isValidReferralCode(referralCode)) return json({ valid: false });
    await ensureReferralTables(env.DB);
    const referral = await findReferralByCode(env.DB, referralCode);
    return json({ valid: Boolean(referral) });
  }

  // -------- GitHub OAuth --------
  if (url.pathname === "/api/auth/github" && request.method === "GET") {
    if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
      return json({ error: "GitHub 登录未配置" }, 500);
    }
    const mode = url.searchParams.get("mode") === "bind" ? "bind" : "login";
    if (mode === "bind") {
      // 绑定必须已登录；绑定目标固定为当前登录账号（邮箱或用户名），避免被注入到其他账号
      const auth = await getAuth(request, env);
      if (!auth) return json({ error: "未登录" }, 401);
      const bindUser = await getUserByAuth(env.DB, auth);
      if (!bindUser) return json({ error: "未登录" }, 401);
      const state = await githubState(env.SECRET_KEY, { mode, bindEmail: auth.email, bindUserId: bindUser.id });
      const authorizeUrl =
        `https://github.com/login/oauth/authorize` +
        `?client_id=${encodeURIComponent(env.GITHUB_CLIENT_ID)}` +
        `&redirect_uri=${encodeURIComponent(GITHUB_REDIRECT_URI)}` +
        `&scope=${encodeURIComponent("read:user user:email")}` +
        `&state=${state}`;
      return json({ authorize_url: authorizeUrl });
    }
    const state = await githubState(env.SECRET_KEY, { mode: "login", bindEmail: "" });
    const authorizeUrl =
      `https://github.com/login/oauth/authorize` +
      `?client_id=${encodeURIComponent(env.GITHUB_CLIENT_ID)}` +
      `&redirect_uri=${encodeURIComponent(GITHUB_REDIRECT_URI)}` +
      `&scope=${encodeURIComponent("read:user user:email")}` +
      `&state=${state}`;
    return new Response(null, { status: 302, headers: { Location: authorizeUrl } });
  }

  if (url.pathname === "/api/auth/github/callback" && request.method === "GET") {
    const frontBase = "https://cslblog.dpdns.org";
    const redirect = (hash: string) =>
      new Response(null, { status: 302, headers: { Location: `${frontBase}/#${hash}` } });
    const code = url.searchParams.get("code") ?? "";
    const state = url.searchParams.get("state") ?? "";
    if (!code || !state) return redirect("/oauth-callback?error=missing_params");
    const parsed = await verifyGithubState(env.SECRET_KEY, state);
    if (!parsed) return redirect("/oauth-callback?error=invalid_state");
    if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) return redirect("/oauth-callback?error=not_configured");
    try {
      const accessToken = await githubExchangeCode(
        env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET, code, GITHUB_REDIRECT_URI
      );
      const gh = await githubUser(accessToken);
      const gid = String(gh.id);
      const user = await env.DB.prepare("SELECT * FROM users WHERE github_id = ?").bind(gid).first<User>();
      const successRedirect = async (u: User, ghName: string) => {
        const token = await createToken(env.SECRET_KEY, u.email, u.username, u.role ?? "user");
        const userJson = encodeURIComponent(JSON.stringify({
          email: u.email,
          username: u.username,
          orange_balance: u.orange_balance ?? 0,
          role: u.role ?? "user",
          github_username: ghName
        }));
        return redirect(`/oauth-callback?token=${encodeURIComponent(token)}&user=${userJson}`);
      };
      if (user) {
        // 已绑定该 GitHub → 直接登录
        return await successRedirect(user, gh.login);
      }
      if (parsed.mode === "bind") {
        // 未绑定但发起的是绑定 → 绑定到当前登录账号
        const owner = parsed.bindUserId ? await getUserById(env.DB, parsed.bindUserId) : null;
        if (!owner) return redirect("/oauth-callback?error=bind_email_not_found");
        await env.DB.prepare("UPDATE users SET github_id = ?, github_username = ? WHERE id = ?")
          .bind(gid, gh.login, owner.id).run();
        return await successRedirect(owner, gh.login);
      }
      // 未绑定且是登录 → 引导先注册/绑定
      return redirect("/oauth-callback?error=unbound&src=github");
    } catch (e) {
      console.error(e);
      return redirect("/oauth-callback?error=github_error");
    }
  }

  if (url.pathname === "/api/auth/github/unbind" && request.method === "POST") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const user = await getUserByAuth(env.DB, auth);
    if (!user) return json({ error: "未登录" }, 401);
    await env.DB.prepare("UPDATE users SET github_id = NULL, github_username = NULL WHERE id = ?")
      .bind(user.id).run();
    return json({ message: "已解绑 GitHub" });
  }

  // -------- CP OAuth --------
  if (url.pathname === "/api/auth/cpoauth" && request.method === "GET") {
    if (!env.CPOAUTH_CLIENT_ID || !env.CPOAUTH_CLIENT_SECRET) {
      return json({ error: "CP OAuth 登录未配置" }, 500);
    }
    const mode = url.searchParams.get("mode") === "bind" ? "bind" : "login";
    const buildAuthUrl = (state: string) =>
      `${CPOAUTH_AUTHORIZE_URL}?response_type=code` +
      `&client_id=${encodeURIComponent(env.CPOAUTH_CLIENT_ID)}` +
      `&redirect_uri=${encodeURIComponent(CPOAUTH_REDIRECT_URI)}` +
      `&scope=${encodeURIComponent("openid profile")}` +
      `&state=${state}`;
    if (mode === "bind") {
      const auth = await getAuth(request, env);
      if (!auth) return json({ error: "未登录" }, 401);
      const bindUser = await getUserByAuth(env.DB, auth);
      if (!bindUser) return json({ error: "未登录" }, 401);
      const state = await githubState(env.SECRET_KEY, { mode, bindEmail: auth.email, bindUserId: bindUser.id });
      return json({ authorize_url: buildAuthUrl(state) });
    }
    const state = await githubState(env.SECRET_KEY, { mode: "login", bindEmail: "" });
    return new Response(null, { status: 302, headers: { Location: buildAuthUrl(state) } });
  }

  if (url.pathname === "/api/auth/cpoauth/callback" && request.method === "GET") {
    const frontBase = "https://cslblog.dpdns.org";
    const redirect = (hash: string) =>
      new Response(null, { status: 302, headers: { Location: `${frontBase}/#${hash}` } });
    const code = url.searchParams.get("code") ?? "";
    const state = url.searchParams.get("state") ?? "";
    if (!code || !state) return redirect("/oauth-callback?error=missing_params");
    const parsed = await verifyGithubState(env.SECRET_KEY, state);
    if (!parsed) return redirect("/oauth-callback?error=invalid_state");
    if (!env.CPOAUTH_CLIENT_ID || !env.CPOAUTH_CLIENT_SECRET) return redirect("/oauth-callback?error=not_configured");
    try {
      const accessToken = await cpoauthExchangeCode(
        env.CPOAUTH_CLIENT_ID, env.CPOAUTH_CLIENT_SECRET, code, CPOAUTH_REDIRECT_URI
      );
      const cp = await cpoauthUser(accessToken);
      const cid = cp.sub ?? cp.username ?? "";
      if (!cid) return redirect("/oauth-callback?error=github_error");
      const cpName = cp.username ?? cp.display_name ?? cid;
      const user = await env.DB.prepare("SELECT * FROM users WHERE cpoauth_id = ?").bind(cid).first<User>();
      const successRedirect = async (u: User, cpName2: string) => {
        const token = await createToken(env.SECRET_KEY, u.email, u.username, u.role ?? "user");
        const userJson = encodeURIComponent(JSON.stringify({
          email: u.email,
          username: u.username,
          orange_balance: u.orange_balance ?? 0,
          role: u.role ?? "user",
          github_username: u.github_username ?? null,
          cpoauth_username: cpName2
        }));
        return redirect(`/oauth-callback?token=${encodeURIComponent(token)}&user=${userJson}`);
      };
      if (user) {
        return await successRedirect(user, cpName);
      }
      if (parsed.mode === "bind") {
        const owner = parsed.bindUserId ? await getUserById(env.DB, parsed.bindUserId) : null;
        if (!owner) return redirect("/oauth-callback?error=bind_email_not_found");
        await env.DB.prepare("UPDATE users SET cpoauth_id = ?, cpoauth_username = ? WHERE id = ?")
          .bind(cid, cpName, owner.id).run();
        return await successRedirect(owner, cpName);
      }
      return redirect("/oauth-callback?error=unbound&src=cpoauth");
    } catch (e) {
      console.error(e);
      return redirect("/oauth-callback?error=github_error");
    }
  }

  if (url.pathname === "/api/auth/cpoauth/unbind" && request.method === "POST") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const user = await getUserByAuth(env.DB, auth);
    if (!user) return json({ error: "未登录" }, 401);
    await env.DB.prepare("UPDATE users SET cpoauth_id = NULL, cpoauth_username = NULL WHERE id = ?")
      .bind(user.id).run();
    return json({ message: "已解绑 CP OAuth" });
  }

  // -------- reset-password（邮箱验证码重置密码）--------
  if (url.pathname === "/api/reset-password" && request.method === "POST") {
    if (!await verifyTurnstile(body.cf_token as string | undefined, "reset", request, env, env.DB)) {
      return json({ error: "人机验证失败，请重试" }, 403);
    }
    const email = String(body.email ?? "").trim();
    const code = String(body.code ?? "").trim();
    const newPassword = String(body.new_password ?? "");
    if (!email || !code || !newPassword) return json({ error: "参数不完整" }, 400);
    if (!isStrongPassword(newPassword)) {
      return json({ error: "密码至少 8 位，并同时包含大写字母、小写字母和数字" }, 400);
    }

    const user = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email)
      .first<{ id: number }>();
    if (!user) return json({ error: "该邮箱尚未注册" }, 404);

    const validCode = await validateCode(env.DB, email, code);
    if (!validCode) return json({ error: "验证码错误或已过期" }, 400);

    await env.DB.batch([
      env.DB.prepare("DELETE FROM codes WHERE id = ?").bind(validCode.id),
      env.DB.prepare("UPDATE users SET password = ? WHERE id = ?")
        .bind(await hashPassword(newPassword), user.id),
      env.DB.prepare("UPDATE user_messages SET is_read = 1 WHERE user_id = ? AND content = ? AND is_read = 0")
        .bind(user.id, WEAK_PASSWORD_REMINDER),
    ]);
    return json({ message: "密码已重置，请使用新密码登录" });
  }

  // -------- send-code（带发送冷却）--------
  if (url.pathname === "/api/send-code" && request.method === "POST") {
    const email = String(body.email ?? "");
    const typeKey = String(body.type ?? "login");
    const type = typeKey === "login" ? "登录" : typeKey === "reset" ? "重置密码" : "注册";
    if (!email) return json({ error: "没邮箱" }, 400);
    // 获取验证码需通过 Turnstile 人机验证（防滥用发送验证码）
    const tsAction = typeKey === "reset" ? "reset" : typeKey === "register" ? "register" : "login";
    if (!await verifyTurnstile(body.cf_token as string | undefined, tsAction, request, env, env.DB)) {
      return json({ error: "人机验证失败，请重试" }, 400);
    }
    if (!env.RESEND_API_KEY) return json({ error: "服务器配置错误：缺少 RESEND_API_KEY" }, 500);
    // 重置密码：邮箱必须已注册
    if (typeKey === "reset") {
      const exists = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
      if (!exists) return json({ error: "该邮箱尚未注册" }, 404);
    }

    // 发送冷却：同一邮箱 60 秒内仅可发送一次
    const last = await env.DB.prepare(
      "SELECT created_at FROM codes WHERE email = ? ORDER BY id DESC LIMIT 1"
    ).bind(email).first<{ created_at: string }>();
    if (last?.created_at) {
      const lastTs = new Date(last.created_at.replace(" ", "T") + "Z").getTime();
      if (Number.isFinite(lastTs) && Date.now() - lastTs < SEND_CODE_COOLDOWN_MS) {
        return json({ error: "发送过于频繁，请 60 秒后再试" }, 429);
      }
    }

    const code = String(Math.floor(100000 + Math.random() * 900000));
    const expiresAt = new Date(Date.now() + CODE_TTL_MS).toISOString();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM codes WHERE is_used = 1 OR expires_at <= ?")
        .bind(new Date().toISOString()),
      env.DB.prepare("DELETE FROM codes WHERE email = ?").bind(email),
      env.DB.prepare("INSERT INTO codes (email, code, expires_at, attempts) VALUES (?, ?, ?, 0)")
        .bind(email, code, expiresAt)
    ]);
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: "Orange Community <onboarding@cslblog.dpdns.org>",
        to: [email],
        subject: `Orange Community ${type}验证码`,
        text: `您的${type}验证码是：${code}，有效期 5 分钟。请勿将验证码透露给他人。`,
        html: verificationEmailHtml(type, code)
      })
    });
    if (!response.ok) return json({ error: "发送失败" }, 500);
    return json({ message: "已发送" });
  }

  // -------- register（签发 token）--------
  if (url.pathname === "/api/register" && request.method === "POST") {
    if (!await verifyTurnstile(body.cf_token as string | undefined, "register", request, env, env.DB)) {
      return json({ error: "人机验证失败，请重试" }, 403);
    }
    const email = String(body.email ?? "");
    const username = String(body.username ?? "");
    const password = String(body.password ?? "");
    const code = String(body.code ?? "");
    const referralCode = String(body.referral_code ?? "").trim();
    if (!email || !password || !code) return json({ error: "缺参数" }, 400);
    const normalizedUsername = username.trim();
    const inputError = validateRegistrationInput(normalizedUsername, password);
    if (inputError) return json({ error: inputError }, 400);

    const validCode = await validateCode(env.DB, email, code);
    if (!validCode) return json({ error: "码不对或过期" }, 400);

    let referral: Awaited<ReturnType<typeof findReferralByCode>> = null;
    if (referralCode) {
      await ensureReferralTables(env.DB);
      referral = await findReferralByCode(env.DB, referralCode);
      if (!referral) return json({ error: "拉新邀请码无效" }, 400);
      if (
        referral.owner_email?.toLowerCase() === email.toLowerCase() ||
        referral.owner_username.toLowerCase() === normalizedUsername.toLowerCase()
      ) {
        return json({ error: "不能使用自己的拉新邀请码注册" }, 400);
      }
    }

    try {
      const statements = [
        env.DB.prepare("DELETE FROM codes WHERE id = ?").bind(validCode.id),
        env.DB.prepare("INSERT INTO users (email, username, password) VALUES (?, ?, ?)")
          .bind(email, normalizedUsername, await hashPassword(password))
      ];
      if (referral) {
        statements.push(env.DB.prepare(
          "INSERT INTO referral_attributions (invitee_user_id, inviter_user_id, referral_code_id) " +
          "SELECT id, ?, ? FROM users WHERE email = ?"
        ).bind(referral.owner_user_id, referral.id, email));
        statements.push(env.DB.prepare(
          "INSERT OR IGNORE INTO referral_rewards " +
          "(invitee_user_id, inviter_user_id, reward_type, reward_date, amount) " +
          "SELECT invitee_user_id, inviter_user_id, 'registration', '', 10 " +
          "FROM referral_attributions WHERE invitee_user_id = " +
          "(SELECT id FROM users WHERE email = ? ORDER BY id DESC LIMIT 1)"
        ).bind(email));
      }
      await env.DB.batch(statements);
    } catch (error) {
      if (error instanceof Error && /UNIQUE constraint failed: users\.email/.test(error.message)) {
        return json({ error: "该邮箱或用户名已注册" }, 400);
      }
      throw error;
    }
    const token = await createToken(env.SECRET_KEY, email, normalizedUsername, "user");
    return json({ message: "注册成功", token, user: {
      email, username: normalizedUsername, orange_balance: 0, role: "user"
    } }, 201);
  }

  // -------- login（签发 token）--------
  if (url.pathname === "/api/login" && request.method === "POST") {
    if (!await verifyTurnstile(body.cf_token as string | undefined, "login", request, env, env.DB)) {
      return json({ error: "人机验证失败，请重试" }, 403);
    }
    const loginMethod = String(body.method ?? "password");
    if (loginMethod !== "password" && loginMethod !== "code") {
      return json({ error: "不支持的登录方式" }, 400);
    }

    // 限流前置检查：同一账号 + IP 连续失败过多时直接拒绝，避免暴力破解
    const attemptId = String(loginMethod === "code" ? body.email ?? "" : body.account ?? "")
      .trim()
      .toLowerCase();
    const ip = clientIp(request);
    if (attemptId) {
      try {
        await ensureLoginAttemptsTable(env.DB);
        const lockedFor = await loginLockMinutes(env.DB, attemptId, ip);
        if (lockedFor) {
          return json({ error: LOGIN_LOCKED_MESSAGE, retry_after_minutes: lockedFor }, 429);
        }
      } catch (e) {
        // 限流表异常不能把登录整体打死，降级为放行并记录
        console.error("[登录限流] 检查失败", e);
      }
    }

    if (loginMethod === "code") {
      const email = String(body.email ?? "");
      const code = String(body.code ?? "");
      if (!email || !code) return json({ error: "邮箱和验证码不能为空" }, 400);
      const user = await getUserByEmail(env.DB, email);
      // 账号不存在与验证码错误返回同一提示，避免枚举账号
      const validCode = user ? await validateCode(env.DB, email, code) : null;
      if (!user || !validCode) {
        await recordLoginFailure(env.DB, email.trim().toLowerCase(), ip).catch(() => {});
        return json({ error: LOGIN_CODE_FAILED_MESSAGE }, 401);
      }
      await env.DB.prepare("DELETE FROM codes WHERE id = ?").bind(validCode.id).run();
      await clearLoginFailures(env.DB, email.trim().toLowerCase(), ip).catch(() => {});
      const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM checkin_records WHERE user_id = ?")
        .bind(user.id).first<{ count: number }>();
      const token = await createToken(env.SECRET_KEY, user.email, user.username, user.role ?? "user");
      return json({ message: `欢迎回来，${user.username}！`, token, user: {
        email: user.email,
        username: user.username,
        orange_balance: user.orange_balance ?? 0,
        sign_in_count: Number(count?.count ?? 0),
        role: user.role ?? "user"
      }});
    }

    const account = String(body.account ?? "");
    const password = String(body.password ?? "");
    if (!account || !password) return json({ error: "账号和密码不能为空" }, 400);
    const user = await getUserByIdentifier(env.DB, account);
    // 账号不存在时也跑一次同代价的哈希校验：统一提示 + 统一耗时
    const passwordOk = user
      ? await verifyPassword(user.password, password)
      : (await verifyPassword(DUMMY_PASSWORD_HASH, password), false);
    if (!user || !passwordOk) {
      await recordLoginFailure(env.DB, account.trim().toLowerCase(), ip).catch(() => {});
      return json({ error: LOGIN_FAILED_MESSAGE }, 401);
    }
    await clearLoginFailures(env.DB, account.trim().toLowerCase(), ip).catch(() => {});
    // 仅密码登录能验证存量密码明文；验证码和 OAuth 登录不推断密码强度。
    const passwordUpdateReminder = !isStrongPassword(password);
    if (passwordUpdateReminder) {
      try {
        await env.DB.prepare(
          "INSERT INTO user_messages (user_id, content, is_read, created_at) " +
          "SELECT ?, ?, 0, ? WHERE NOT EXISTS (" +
          "SELECT 1 FROM user_messages WHERE user_id = ? AND content = ? AND is_read = 0)"
        ).bind(
          user.id,
          WEAK_PASSWORD_REMINDER,
          new Date().toISOString(),
          user.id,
          WEAK_PASSWORD_REMINDER
        ).run();
      } catch (e) {
        // 提醒写入失败不能阻止用户登录；记录错误以便排查消息投递问题。
        console.error("[密码安全提醒] 写入系统消息失败", e);
      }
    }
    const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM checkin_records WHERE user_id = ?")
      .bind(user.id).first<{ count: number }>();
    const token = await createToken(env.SECRET_KEY, user.email, user.username, user.role ?? "user");
    return json({
      message: `欢迎回来，${user.username}！`,
      token,
      password_update_reminder: passwordUpdateReminder,
      user: {
        email: user.email,
        username: user.username,
        orange_balance: user.orange_balance ?? 0,
        sign_in_count: Number(count?.count ?? 0),
        role: user.role ?? "user"
      }
    });
  }

  // -------- checkin（Bearer token + 东八区日期 + 唯一约束）--------
  if (url.pathname === "/api/checkin" && request.method === "POST") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "请先登录后再签到" }, 401);
    const user = await getUserByAuth(env.DB, auth);
    if (!user) return json({ error: "用户不存在" }, 404);
    const date = todayCN();
    if (user.last_sign_in_date === date) {
      return json({ error: "今日已签到", orange_balance: user.orange_balance ?? 0 }, 409);
    }
    await ensureReferralTables(env.DB);
    const balance = Number(user.orange_balance ?? 0) + 5;
    await env.DB.batch([
      env.DB.prepare("INSERT INTO checkin_records (user_id, checkin_date, points) VALUES (?, ?, 5)").bind(user.id, date),
      env.DB.prepare("UPDATE users SET orange_balance = ?, last_sign_in_date = ? WHERE id = ?").bind(balance, date, user.id),
      env.DB.prepare(
        "INSERT INTO orange_transactions " +
        "(user_id, amount, balance_after, transaction_type, description) " +
        "VALUES (?, 5, ?, 'checkin', '每日签到奖励')"
      ).bind(user.id, balance),
      env.DB.prepare(
        "INSERT OR IGNORE INTO referral_rewards " +
        "(invitee_user_id, inviter_user_id, reward_type, reward_date, amount) " +
        "SELECT invitee_user_id, inviter_user_id, 'daily_checkin', ?, 2 " +
        "FROM referral_attributions WHERE invitee_user_id = ?"
      ).bind(date, user.id)
    ]);
    const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM checkin_records WHERE user_id = ?")
      .bind(user.id).first<{ count: number }>();
    return json({ message: "签到成功", points: 5, orange_balance: balance, last_sign_in_date: date, sign_in_count: Number(count?.count ?? 0), has_checked_in_today: true });
  }

  // -------- 帖子广场 --------
  // GET /api/posts：帖子列表（倒序，可选 limit）
  if (url.pathname === "/api/posts" && request.method === "GET") {
    await ensurePostsTable(env.DB);
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 50) || 50, 1), 100);
    const rows = await env.DB.prepare(
      "SELECT id, user_id, username, title, content, created_at FROM posts ORDER BY id DESC LIMIT ?"
    ).bind(limit).all<Post>();
    return json({ posts: rows.results });
  }

  // DELETE /api/posts?id=：删帖（作者本人或管理员）
  if (url.pathname === "/api/posts" && request.method === "DELETE") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const user = await getUserByAuth(env.DB, auth);
    if (!user) return json({ error: "未登录" }, 401);
    const id = Number(url.searchParams.get("id"));
    if (!id) return json({ error: "缺少帖子 id" }, 400);
    const post = await env.DB.prepare("SELECT * FROM posts WHERE id = ?").bind(id).first<Post>();
    if (!post) return json({ error: "帖子不存在" }, 404);
    if (post.user_id !== user.id && !isAdminRole(user.role)) {
      return json({ error: "无权删除该帖子" }, 403);
    }
    await env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(id).run();
    // 管理员删除了别人的帖子：给作者发系统消息（作者自己删 / 管理员删自己 不通知）
    if (isAdminRole(user.role) && post.user_id !== user.id) {
      await env.DB.prepare(
        "INSERT INTO user_messages (user_id, content, is_read, created_at) VALUES (?, ?, 0, ?)"
      ).bind(post.user_id, `管理员删除了你的帖子《${post.title}》`, new Date().toISOString()).run();
    }
    return json({ success: true, id });
  }

  // POST /api/posts：发帖（鉴权 + 敏感词过滤后入库）
  if (url.pathname === "/api/posts" && request.method === "POST") {
    await ensurePostsTable(env.DB);
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const user = await getUserByAuth(env.DB, auth);
    if (!user) return json({ error: "未登录" }, 401);
    if (isUserBanned(user)) {
      return json({
        error: "你的账号已被封禁，暂时不能发帖",
        reason: user.ban_reason ?? "",
        banned_until: user.banned_until
      }, 403);
    }
    const title = String(body.title ?? "").trim();
    const content = String(body.content ?? "").trim();
    if (!title) return json({ error: "标题不能为空" }, 400);
    if (title.length > 80) return json({ error: "标题最长 80 字" }, 400);
    if (!content) return json({ error: "内容不能为空" }, 400);
    if (content.length > 5000) return json({ error: "内容最长 5000 字" }, 400);
    const titleResult = filterProfanity(title);
    const contentResult = filterProfanity(content);
    const post = await env.DB.prepare(
      "INSERT INTO posts (user_id, username, title, content, created_at) VALUES (?, ?, ?, ?, ?)"
    ).bind(
      user.id,
      user.username,
      titleResult.filteredText,
      contentResult.filteredText,
      new Date().toISOString()
    ).first<Post>();
    const profaneWords = [...new Set([...titleResult.profaneWords, ...contentResult.profaneWords])];
    return json({
      safe: profaneWords.length === 0,
      filteredTitle: titleResult.filteredText,
      filteredContent: contentResult.filteredText,
      profaneWords,
      post: post ?? null
    });
  }

  // -------- user/messages（Bearer token）：管理员改过资料后给本人看的提示 --------
  if (url.pathname === "/api/user/messages" && request.method === "GET") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const me = await getUserByAuth(env.DB, auth);
    if (!me) return json({ error: "未登录" }, 401);
    const rows = await env.DB.prepare(
      "SELECT id, content, created_at FROM user_messages " +
      "WHERE user_id = ? AND is_read = 0 ORDER BY id DESC LIMIT 10"
    ).bind(me.id).all();
    return json({ messages: rows.results });
  }

  if (url.pathname === "/api/user/ban-status" && request.method === "GET") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const user = await getUserByAuth(env.DB, auth);
    if (!user) return json({ error: "未登录" }, 401);
    return json({
      is_banned: isUserBanned(user),
      reason: isUserBanned(user) ? user.ban_reason ?? "" : null,
      duration_days: isUserBanned(user) ? user.ban_duration_days ?? null : null,
      banned_until: isUserBanned(user) ? user.banned_until : null
    });
  }

  if (url.pathname === "/api/user/messages/read" && request.method === "POST") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const me = await getUserByAuth(env.DB, auth);
    if (!me) return json({ error: "未登录" }, 401);
    await env.DB.prepare(
      "UPDATE user_messages SET is_read = 1 WHERE user_id = ? AND is_read = 0"
    ).bind(me.id).run();
    return json({ message: "已读" });
  }

  // -------- admin/users（Bearer token + admin）--------
  if (url.pathname === "/api/admin/users" && request.method === "GET") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const admin = await getUserByAuth(env.DB, auth);
    if (!admin || !isAdminRole(admin.role)) return json({ error: "无权限" }, 403);
    const users = await env.DB.prepare(
      "SELECT id, email, username, orange_balance, role, is_banned, ban_reason, ban_duration_days, banned_until FROM users ORDER BY id"
    ).all<User>();
    return json({
      can_manage_super_admins: isProtectedUser(admin, env),
      users: users.results.map((user) => ({
        ...user,
        is_banned: isUserBanned(user),
        is_protected: isProtectedUser({ email: String(user.email), username: String(user.username) }, env)
      }))
    });
  }

  // -------- admin/users/update（Bearer token + 非负余额 + 保护账号）--------
  if (url.pathname === "/api/admin/users/update" && request.method === "POST") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const admin = await getUserByAuth(env.DB, auth);
    if (!admin || !isAdminRole(admin.role)) return json({ error: "无权限" }, 403);

    const target = await env.DB.prepare(
      "SELECT id, email, username, orange_balance, role, is_banned, banned_until FROM users WHERE id = ?"
    )
      .bind(Number(body.id)).first<User>();
    if (!target) return json({ error: "用户不存在" }, 404);
    const role = String(body.role ?? "").toLowerCase();
    if (!["admin", "super_admin", "user"].includes(role)) return json({ error: "角色值无效" }, 400);
    if (isProtectedUser(target, env) && (target.role !== "super_admin" || role !== target.role)) {
      return json({ error: "orange 账号的超级管理员角色不可修改" }, 403);
    }
    if (role === "super_admin" && isUserBanned(target)) {
      return json({ error: "请先解除该账号的封禁，再授予超级管理员权限" }, 400);
    }
    if (target.id === admin.id && role !== target.role) {
      return json({ error: "管理员不能修改自己的角色" }, 403);
    }
    if (role !== target.role && (role === "super_admin" || target.role === "super_admin") && !isProtectedUser(admin, env)) {
      return json({ error: "只有 orange 账号可以授予或撤销超级管理员权限" }, 403);
    }
    const balance = Number(body.orange_balance);
    if (!Number.isInteger(balance) || balance < 0) return json({ error: "橙子数量必须为非负整数" }, 400);
    await ensureReferralTables(env.DB);
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET orange_balance = ?, role = ? WHERE id = ?")
        .bind(balance, role, target.id),
      env.DB.prepare(
        "INSERT INTO orange_transactions " +
        "(user_id, amount, balance_after, transaction_type, description) " +
        "SELECT id, ?, orange_balance, 'admin_adjustment', '管理员调整橙子余额' " +
        "FROM users WHERE id = ? AND orange_balance != ?"
      ).bind(balance - Number(target.orange_balance ?? 0), target.id, Number(target.orange_balance ?? 0)),
      env.DB.prepare(
        "INSERT INTO admin_audit_logs " +
        "(admin_email, admin_username, target_user_id, target_email, target_username, " +
        "old_balance, new_balance, old_role, new_role) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(
        admin.email ?? "",
        admin.username,
        target.id,
        target.email ?? "",
        target.username,
        Number(target.orange_balance ?? 0),
        balance,
        target.role ?? "user",
        role
      )
    ]);
    // 给「被修改的用户本人」留一条消息，下次他登录时弹窗告知
    const oldRoleLabel = roleLabel(target.role ?? "user");
    const newRoleLabel = roleLabel(role);
    await env.DB.prepare(
      "INSERT INTO user_messages (user_id, content, is_read, created_at) VALUES (?, ?, 0, ?)"
    ).bind(
      target.id,
      `管理员修改了你的账号信息\n橙子数量：${Number(target.orange_balance ?? 0)} → ${balance}\n角色：${oldRoleLabel} → ${newRoleLabel}`,
      new Date().toISOString()
    ).run();
    return json({ message: "更新成功", id: target.id, orange_balance: balance, role });
  }

  if (url.pathname === "/api/admin/users/ban" && request.method === "POST") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const admin = await getUserByAuth(env.DB, auth);
    if (!admin || !isAdminRole(admin.role)) return json({ error: "无权限" }, 403);

    const id = Number(body.id);
    const reason = String(body.reason ?? "").trim();
    const rawDuration = body.duration_days;
    const durationDays = rawDuration === null || rawDuration === undefined || rawDuration === ""
      ? null
      : Number(rawDuration);
    if (!Number.isInteger(id) || id <= 0) return json({ error: "用户编号无效" }, 400);
    if (!reason) return json({ error: "封禁原因必填" }, 400);
    if (reason.length > 500) return json({ error: "封禁原因不能超过 500 字" }, 400);
    if (durationDays !== null && (!Number.isSafeInteger(durationDays) || durationDays <= 0)) {
      return json({ error: "临时封禁天数必须为正整数" }, 400);
    }

    const target = await env.DB.prepare(
      "SELECT id, email, username, role, is_banned, ban_reason, ban_duration_days, banned_until FROM users WHERE id = ?"
    ).bind(id).first<User>();
    if (!target) return json({ error: "用户不存在" }, 404);
    if (target.id === admin.id) return json({ error: "不能封禁自己的账号" }, 403);
    if (isProtectedUser(target, env)) return json({ error: "orange 账号不能被封禁" }, 403);
    if (target.role === "super_admin") return json({ error: "超级管理员不能被封禁" }, 403);

    let bannedUntil: string | null = null;
    if (durationDays !== null) {
      const expiryTimestamp = Date.now() + durationDays * 24 * 3600_000;
      if (!Number.isFinite(expiryTimestamp) || !Number.isFinite(new Date(expiryTimestamp).getTime())) {
        return json({ error: "临时封禁期限超出有效范围" }, 400);
      }
      bannedUntil = new Date(expiryTimestamp).toISOString();
    }
    const message = bannedUntil
      ? `你的账号已被临时封禁并禁言 ${durationDays} 天，至 ${formatBeijingDateTime(bannedUntil)}。原因：${reason}`
      : `你的账号已被永久封禁并禁言。原因：${reason}`;
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE users SET is_banned = 1, ban_reason = ?, ban_duration_days = ?, banned_until = ? WHERE id = ?"
      ).bind(reason, durationDays, bannedUntil, target.id),
      env.DB.prepare(
        "INSERT INTO user_messages (user_id, content, is_read, created_at) VALUES (?, ?, 0, ?)"
      ).bind(target.id, message, new Date().toISOString())
    ]);
    return json({ message: "账号已封禁", is_banned: true, banned_until: bannedUntil });
  }

  if (url.pathname === "/api/admin/users/unban" && request.method === "POST") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const admin = await getUserByAuth(env.DB, auth);
    if (!admin || !isAdminRole(admin.role)) return json({ error: "无权限" }, 403);

    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) return json({ error: "用户编号无效" }, 400);
    const target = await env.DB.prepare(
      "SELECT id, email, username, role, is_banned, ban_reason, ban_duration_days, banned_until FROM users WHERE id = ?"
    ).bind(id).first<User>();
    if (!target) return json({ error: "用户不存在" }, 404);
    if (target.id === admin.id) return json({ error: "不能操作自己的封禁状态" }, 403);
    if (isProtectedUser(target, env)) return json({ error: "orange 账号不能被封禁" }, 403);
    if (target.role === "super_admin") return json({ error: "超级管理员不能被封禁" }, 403);
    if (!isUserBanned(target)) return json({ error: "该账号当前未被封禁" }, 400);

    await env.DB.batch([
      env.DB.prepare(
        "UPDATE users SET is_banned = 0, ban_reason = NULL, ban_duration_days = NULL, banned_until = NULL WHERE id = ?"
      ).bind(target.id),
      env.DB.prepare(
        "INSERT INTO user_messages (user_id, content, is_read, created_at) VALUES (?, ?, 0, ?)"
      ).bind(target.id, "你的账号封禁已解除，现已恢复发帖权限。", new Date().toISOString())
    ]);
    return json({ message: "已解除账号封禁", is_banned: false });
  }

  // -------- admin/logs（Bearer token + activity_logs）--------
  if (url.pathname === "/api/admin/logs" && request.method === "GET") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const admin = await getUserByAuth(env.DB, auth);
    if (!admin || !isAdminRole(admin.role)) return json({ error: "无权限" }, 403);
    const logs = await env.DB.prepare(
      "SELECT id, actor_email, actor_username, action, action_detail, method, path, status, created_at " +
      "FROM activity_logs ORDER BY id DESC LIMIT 100"
    ).all();
    return json({ logs: logs.results });
  }

  // -------- admin/invites（生成/查看邀请码，仅管理员）--------
  if (url.pathname === "/api/admin/invites" && request.method === "GET") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const admin = await getUserByAuth(env.DB, auth);
    if (!admin || !isAdminRole(admin.role)) return json({ error: "无权限" }, 403);
    const rows = await env.DB.prepare(
      "SELECT ic.id, ic.code, ic.created_by, ic.created_at, ic.expires_at, ic.status, " +
      "ic.used_by, ic.used_at, u.username AS used_by_name " +
      "FROM invite_codes ic LEFT JOIN users u ON u.id = ic.used_by " +
      "ORDER BY ic.id DESC LIMIT 100"
    ).all();
    // 过期但 status 仍为 active 的历史数据，展示为「已过期」
    const parseTs = (value: string | null) => {
      if (!value) return NaN;
      const s = String(value).trim();
      if (!s) return NaN;
      if (/Z$/i.test(s) || /[+-]\d{2}:?\d{2}$/.test(s)) return new Date(s).getTime();
      return new Date(s.replace(" ", "T") + "Z").getTime();
    };
    const nowTs = Date.now();
    const invites = (rows.results as any[]).map((row) => {
      let status = row.status;
      if (status === "active") {
        const ts = parseTs(row.expires_at);
        if (Number.isFinite(ts) && ts < nowTs) status = "expired";
      }
      return { ...row, status };
    });
    return json({ invites });
  }

  if (url.pathname === "/api/admin/invites" && request.method === "POST") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const admin = await getUserByAuth(env.DB, auth);
    if (!admin || !isAdminRole(admin.role)) return json({ error: "无权限" }, 403);
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
    let code = "";
    for (let i = 0; i < 8; i++) code += chars[Math.floor(Math.random() * chars.length)];
    const days = Number(body.expires_in_days ?? 7);
    if (!Number.isInteger(days) || days <= 0) {
      return json({ error: "有效期天数请填写大于 0 的整数" }, 400);
    }
    const expiresAt = new Date(Date.now() + days * 24 * 3600_000).toISOString();
    await env.DB.prepare(
      "INSERT INTO invite_codes (code, created_by, expires_at) VALUES (?, ?, ?)"
    ).bind(code, admin.username ?? admin.email, expiresAt).run();
    return json({ message: "邀请码已生成", code, expires_at: expiresAt }, 201);
  }

  // -------- register/invite（邀请注册，无邮箱用户以用户名记录）--------
  if (url.pathname === "/api/register/invite" && request.method === "POST") {
    if (!await verifyTurnstile(body.cf_token as string | undefined, "register", request, env, env.DB)) {
      return json({ error: "人机验证失败，请重试" }, 403);
    }
    const invite = String(body.invite ?? "");
    const username = String(body.username ?? "").trim();
    const password = String(body.password ?? "");
    const email = String(body.email ?? "").trim();
    const referralCode = String(body.referral_code ?? "").trim();
    if (!invite || !username || !password) return json({ error: "请填写邀请码、用户名和密码" }, 400);
    const inputError = validateRegistrationInput(username, password);
    if (inputError) return json({ error: inputError }, 400);
    const inv = await env.DB.prepare(
      "SELECT id, status, expires_at FROM invite_codes WHERE code = ? LIMIT 1"
    ).bind(invite).first<{ id: number; status: string; expires_at: string | null }>();
    if (!inv) return json({ error: "邀请码不存在" }, 400);
    if (inv.status !== "active") return json({ error: "邀请码已失效" }, 400);
    if (inv.expires_at && new Date(inv.expires_at).getTime() < Date.now()) {
      return json({ error: "邀请码已过期" }, 400);
    }
    if (await env.DB.prepare("SELECT id FROM users WHERE username = ?").bind(username).first()) {
      return json({ error: "该用户名已注册" }, 400);
    }
    if (email && await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first()) {
      return json({ error: "该邮箱已被绑定" }, 400);
    }
    let referral: Awaited<ReturnType<typeof findReferralByCode>> = null;
    if (referralCode) {
      await ensureReferralTables(env.DB);
      referral = await findReferralByCode(env.DB, referralCode);
      if (!referral) return json({ error: "拉新邀请码无效" }, 400);
      if (
        referral.owner_username.toLowerCase() === username.toLowerCase() ||
        (email && referral.owner_email?.toLowerCase() === email.toLowerCase())
      ) {
        return json({ error: "不能使用自己的拉新邀请码注册" }, 400);
      }
    }
    const statements = [
      env.DB.prepare("INSERT INTO users (email, username, password) VALUES (?, ?, ?)")
        .bind(email || null, username, await hashPassword(password))
    ];
    if (referral) {
      statements.push(env.DB.prepare(
        "INSERT INTO referral_attributions (invitee_user_id, inviter_user_id, referral_code_id) " +
        "SELECT id, ?, ? FROM users WHERE username = ? AND email IS ? ORDER BY id DESC LIMIT 1"
      ).bind(referral.owner_user_id, referral.id, username, email || null));
      statements.push(env.DB.prepare(
        "INSERT OR IGNORE INTO referral_rewards " +
        "(invitee_user_id, inviter_user_id, reward_type, reward_date, amount) " +
        "SELECT invitee_user_id, inviter_user_id, 'registration', '', 10 " +
        "FROM referral_attributions WHERE invitee_user_id = " +
        "(SELECT id FROM users WHERE username = ? AND email IS ? ORDER BY id DESC LIMIT 1)"
      ).bind(username, email || null));
    }
    await env.DB.batch(statements);
    const newUser = await getUserByUsername(env.DB, username);
    if (!newUser) return json({ error: "注册失败，请重试" }, 500);
    await env.DB.prepare(
      "UPDATE invite_codes SET status = 'used', used_by = ?, used_at = ? WHERE id = ?"
    ).bind(newUser.id, new Date().toISOString(), inv.id).run();
    const token = await createToken(env.SECRET_KEY, newUser.email ?? "", username, "user");
    return json({ message: "注册成功", token, user: {
      email: newUser.email ?? null,
      has_email: !!newUser.email,
      username,
      orange_balance: 0,
      role: "user"
    } }, 201);
  }

  // -------- user/bind-email（无邮箱用户绑定邮箱）--------
  if (url.pathname === "/api/user/bind-email" && request.method === "POST") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const user = await getUserByAuth(env.DB, auth);
    if (!user) return json({ error: "未登录" }, 401);
    const email = String(body.email ?? "").trim();
    const code = String(body.code ?? "");
    if (!email || !code) return json({ error: "邮箱和验证码不能为空" }, 400);
    const taken = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
    if (taken) return json({ error: "该邮箱已被其他账号绑定" }, 400);
    const validCode = await validateCode(env.DB, email, code);
    if (!validCode) return json({ error: "验证码错误或已过期" }, 400);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM codes WHERE id = ?").bind(validCode.id),
      env.DB.prepare("UPDATE users SET email = ? WHERE id = ?").bind(email, user.id)
    ]);
    return json({ message: "邮箱绑定成功", email, has_email: true });
  }


  // ============================ OAuth 授权登录 ============================
  // ---------- 应用 info（公开，供前端渲染同意页）----------
  if (url.pathname === "/api/oauth/app-info" && request.method === "GET") {
    await ensureOAuthTables(env.DB);
    const clientId = (url.searchParams.get("client_id") || "").trim();
    const redirectUri = (url.searchParams.get("redirect_uri") || "").trim();
    if (!clientId) return json({ error: "缺少 client_id" }, 400);
    const app = await env.DB.prepare(
      "SELECT * FROM oauth_apps WHERE client_id = ? AND status = 'active'"
    ).bind(clientId).first<OAuthAppRow>();
    if (!app) return json({ error: "应用不存在或已停用" }, 404);
    const allow = parseRedirects(app.redirect_uris);
    const scopes = scopeNames(app.scope);
    return json({
      client_id: app.client_id,
      name: app.name,
      scope: scopes.join(" "),
      scopes,
      scope_catalog: scopes.map((k) => ({ key: k, label: SCOPE_CATALOG[k]?.label ?? k, desc: SCOPE_CATALOG[k]?.desc ?? "" })),
      redirect_ok: redirectUri ? allow.includes(redirectUri) : false
    });
  }

  // ---------- 我的应用列表 ----------
  if (url.pathname === "/api/oauth/apps" && request.method === "GET") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const user = await getUserByAuth(env.DB, auth);
    if (!user) return json({ error: "未登录" }, 401);
    await ensureOAuthTables(env.DB);
    const rows = await env.DB.prepare(
      "SELECT client_id, name, redirect_uris, scope, created_at, status FROM oauth_apps WHERE owner_id = ? ORDER BY id DESC"
    ).bind(user.id).all();
    const apps = (rows.results ?? []).map((r) => {
      const row = r as Record<string, unknown>;
      return {
        client_id: String(row.client_id),
        name: String(row.name),
        redirect_uris: parseRedirects(String(row.redirect_uris)),
        scope: scopeNames(row.scope).join(" "),
        scopes: scopeNames(row.scope),
        created_at: String(row.created_at),
        status: String(row.status ?? "active")
      };
    });
    return json({ apps });
  }

  // ---------- 创建应用（任意已登录用户）----------
  if (url.pathname === "/api/oauth/apps" && request.method === "POST") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const user = await getUserByAuth(env.DB, auth);
    if (!user) return json({ error: "未登录" }, 401);
    await ensureOAuthTables(env.DB);
    const name = String(body.name ?? "").trim();
    if (!name || name.length > 40) return json({ error: "应用名称需 1-40 个字符" }, 400);
    const normalized = normalizeRedirects(body.redirect_uris);
    if (normalized.error) return json({ error: normalized.error }, 400);
    const owned = await env.DB.prepare("SELECT COUNT(*) AS c FROM oauth_apps WHERE owner_id = ?")
      .bind(user.id).first<{ c: number }>();
    if (Number(owned?.c ?? 0) >= 5) return json({ error: "每个账号最多创建 5 个应用" }, 400);
    const clientId = "oc_" + randHex(8);
    const clientSecret = "ocs_" + randHex(24);
    const secretHash = await hashPassword(clientSecret);
    const createdAt = new Date().toISOString();
    const scopes = parseScopes(body.scopes);
    await env.DB.prepare(
      "INSERT INTO oauth_apps (owner_id, name, client_id, secret_hash, redirect_uris, scope, created_at, status) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, 'active')"
    ).bind(user.id, name, clientId, secretHash, JSON.stringify(normalized.list), JSON.stringify(scopes), createdAt).run();
    return json({
      client_id: clientId,
      client_secret: clientSecret,
      name,
      redirect_uris: normalized.list,
      scopes,
      scope: scopes.join(" "),
      created_at: createdAt,
      note: "client_secret 只显示这一次，请立即保存"
    }, 201);
  }

  // ---------- 重置密钥 ----------
  if (url.pathname === "/api/oauth/apps/rotate" && request.method === "POST") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const user = await getUserByAuth(env.DB, auth);
    if (!user) return json({ error: "未登录" }, 401);
    const clientId = String(body.client_id ?? "").trim();
    const app = await env.DB.prepare("SELECT * FROM oauth_apps WHERE client_id = ? AND owner_id = ?")
      .bind(clientId, user.id).first<OAuthAppRow>();
    if (!app) return json({ error: "应用不存在" }, 404);
    const clientSecret = "ocs_" + randHex(24);
    const secretHash = await hashPassword(clientSecret);
    await env.DB.prepare("UPDATE oauth_apps SET secret_hash = ? WHERE client_id = ?")
      .bind(secretHash, clientId).run();
    return json({ client_id: clientId, client_secret: clientSecret, note: "旧密钥已失效，新密钥只显示这一次" });
  }

  // ---------- 删除应用 ----------
  if (url.pathname === "/api/oauth/apps" && request.method === "DELETE") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const user = await getUserByAuth(env.DB, auth);
    if (!user) return json({ error: "未登录" }, 401);
    const clientId = (url.searchParams.get("client_id") || "").trim();
    const app = await env.DB.prepare("SELECT id FROM oauth_apps WHERE client_id = ? AND owner_id = ?")
      .bind(clientId, user.id).first<{ id: number }>();
    if (!app) return json({ error: "应用不存在" }, 404);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM oauth_apps WHERE client_id = ?").bind(clientId),
      env.DB.prepare("DELETE FROM oauth_codes WHERE client_id = ?").bind(clientId),
      env.DB.prepare("DELETE FROM oauth_tokens WHERE client_id = ?").bind(clientId)
    ]);
    return json({ message: "应用已删除", client_id: clientId });
  }

  // ---------- 用户授权（前端同意页调用，需登录）----------
  if (url.pathname === "/api/oauth/authorize" && request.method === "POST") {
    const auth = await getAuth(request, env);
    if (!auth) return json({ error: "未登录" }, 401);
    const user = await getUserByAuth(env.DB, auth);
    if (!user) return json({ error: "未登录" }, 401);
    await ensureOAuthTables(env.DB);
    const clientId = String(body.client_id ?? "").trim();
    const redirectUri = String(body.redirect_uri ?? "").trim();
    const state = String(body.state ?? "");
    const decision = String(body.decision ?? "allow");
    const app = await env.DB.prepare(
      "SELECT * FROM oauth_apps WHERE client_id = ? AND status = 'active'"
    ).bind(clientId).first<OAuthAppRow>();
    if (!app) return json({ error: "应用不存在或已停用" }, 404);
    if (!parseRedirects(app.redirect_uris).includes(redirectUri)) {
      return json({ error: "回调地址与应用登记的不一致" }, 400);
    }
    if (decision !== "allow") {
      return json({ redirect: buildRedirect(redirectUri, { error: "access_denied", state }) });
    }
    const code = "occ_" + randHex(16);
    await env.DB.prepare(
      "INSERT INTO oauth_codes (code, client_id, user_id, redirect_uri, scope, expires_at, used, created_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, 0, ?)"
    ).bind(code, clientId, user.id, redirectUri, app.scope ?? "basic", Date.now() + 300_000, new Date().toISOString()).run();
    return json({ redirect: buildRedirect(redirectUri, { code, state }) });
  }

  // ---------- 换取 access_token（服务器对服务器，无需登录态）----------
  if (url.pathname === "/oauth/token" && request.method === "POST") {
    await ensureOAuthTables(env.DB);
    let params: Record<string, string> = {};
    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("application/x-www-form-urlencoded")) {
      const text = await request.text();
      params = Object.fromEntries(new URLSearchParams(text).entries());
    } else {
      for (const [k, v] of Object.entries(body)) params[k] = String(v ?? "");
    }
    if (String(params.grant_type ?? "") !== "authorization_code") {
      return json({ error: "unsupported_grant_type" }, 400);
    }
    const clientId = String(params.client_id ?? "").trim();
    const clientSecret = String(params.client_secret ?? "");
    const code = String(params.code ?? "").trim();
    const redirectUri = String(params.redirect_uri ?? "").trim();
    if (!clientId || !clientSecret || !code) return json({ error: "invalid_request" }, 400);
    const app = await env.DB.prepare("SELECT * FROM oauth_apps WHERE client_id = ? AND status = 'active'")
      .bind(clientId).first<OAuthAppRow>();
    if (!app) return json({ error: "invalid_client" }, 401);
    const secretOk = await verifyPassword(app.secret_hash, clientSecret);
    if (!secretOk) return json({ error: "invalid_client" }, 401);
    const row = await env.DB.prepare("SELECT * FROM oauth_codes WHERE code = ?").bind(code).first<{
      code: string; client_id: string; user_id: number; redirect_uri: string; scope: string;
      expires_at: number; used: number;
    }>();
    if (!row) return json({ error: "invalid_grant" }, 400);
    if (row.used) return json({ error: "invalid_grant" }, 400);
    if (Number(row.expires_at) < Date.now()) return json({ error: "invalid_grant" }, 400);
    if (row.client_id !== clientId) return json({ error: "invalid_grant" }, 400);
    if (row.redirect_uri !== redirectUri) return json({ error: "invalid_grant" }, 400);
    await env.DB.prepare("UPDATE oauth_codes SET used = 1 WHERE code = ?").bind(code).run();
    const accessToken = "oat_" + randHex(24);
    const tokenHash = await sha256Hex(accessToken);
    const expiresAt = Date.now() + 30 * 24 * 3600 * 1000;
    await env.DB.prepare(
      "INSERT INTO oauth_tokens (token_hash, client_id, user_id, scope, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(tokenHash, clientId, row.user_id, row.scope ?? "basic", expiresAt, new Date().toISOString()).run();
    return json({ access_token: accessToken, token_type: "Bearer", expires_in: 2592000, scope: row.scope ?? "basic" });
  }

  // ---------- 用户信息（Bearer access_token）----------
  if (url.pathname === "/oauth/userinfo" && request.method === "GET") {
    await ensureOAuthTables(env.DB);
    const header = request.headers.get("Authorization") ?? "";
    if (!header.startsWith("Bearer ")) return json({ error: "invalid_token" }, 401);
    const tokenHash = await sha256Hex(header.slice(7).trim());
    const row = await env.DB.prepare("SELECT * FROM oauth_tokens WHERE token_hash = ?")
      .bind(tokenHash).first<{ client_id: string; user_id: number; scope: string; expires_at: number }>();
    if (!row) return json({ error: "invalid_token" }, 401);
    if (Number(row.expires_at) < Date.now()) return json({ error: "invalid_token" }, 401);
    const user = await getUserById(env.DB, Number(row.user_id));
    if (!user) return json({ error: "invalid_token" }, 401);
    const granted = scopeNames(row.scope);
    const out: Record<string, unknown> = {
      sub: String(user.id),
      username: user.username,
      client_id: row.client_id,
      scope: granted.join(" ")
    };
    if (granted.includes("email")) out.email = user.email ?? null;
    if (granted.includes("role")) out.role = user.role ?? "user";
    return json(out);
  }

  // ---------- 站点自用：按名称登记应用（仅审计密钥可调用，归属站点所有者账号）----------
  if (url.pathname === "/api/oauth/admin/bootstrap" && request.method === "POST") {
    const expected = env.OAUTH_AUDIT_KEY ?? "";
    if (!expected || request.headers.get("x-audit-key") !== expected) return json({ error: "forbidden" }, 403);
    await ensureOAuthTables(env.DB);
    const name = String(body.name ?? "K1 开机站").trim();
    if (!name || name.length > 40) return json({ error: "应用名称需 1-40 个字符" }, 400);
    const normalized = normalizeRedirects(body.redirect_uris);
    if (normalized.error) return json({ error: normalized.error }, 400);
    const uname = String(body.owner_username ?? env.ORANGE_PROTECTED_ADMIN_USERNAME ?? "").trim();
    if (!uname) return json({ error: "未指定应用归属账号" }, 400);
    const owner = await getUserByUsername(env.DB, uname);
    if (!owner) return json({ error: "找不到归属账号" }, 404);
    const clientSecret = "ocs_" + randHex(24);
    const secretHash = await hashPassword(clientSecret);
    const scopes = parseScopes(body.scopes);
    const existing = await env.DB.prepare("SELECT * FROM oauth_apps WHERE owner_id = ? AND name = ?")
      .bind(owner.id, name).first<OAuthAppRow>();
    if (existing) {
      await env.DB.prepare("UPDATE oauth_apps SET secret_hash = ?, redirect_uris = ?, scope = ?, status = 'active' WHERE client_id = ?")
        .bind(secretHash, JSON.stringify(normalized.list), JSON.stringify(scopes), existing.client_id).run();
      return json({ client_id: existing.client_id, client_secret: clientSecret, rotated: true, owner_id: owner.id, redirect_uris: normalized.list, scopes });
    }
    const clientId = "oc_" + randHex(8);
    await env.DB.prepare(
      "INSERT INTO oauth_apps (owner_id, name, client_id, secret_hash, redirect_uris, scope, created_at, status) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, 'active')"
    ).bind(owner.id, name, clientId, secretHash, JSON.stringify(normalized.list), JSON.stringify(scopes), new Date().toISOString()).run();
    return json({ client_id: clientId, client_secret: clientSecret, rotated: false, owner_id: owner.id, redirect_uris: normalized.list, scopes }, 201);
  }

  // ---------- 应用审计（定时抽查用，只读）----------
  if (url.pathname === "/api/oauth/audit" && request.method === "GET") {
    const expected = env.OAUTH_AUDIT_KEY ?? "";
    if (!expected) return json({ error: "审计未配置" }, 403);
    if (request.headers.get("x-audit-key") !== expected) return json({ error: "forbidden" }, 403);
    await ensureOAuthTables(env.DB);
    const apps = await env.DB.prepare(
      "SELECT client_id, name, owner_id, redirect_uris, created_at, status FROM oauth_apps ORDER BY id DESC"
    ).all();
    const tokens = await env.DB.prepare("SELECT COUNT(*) AS c FROM oauth_tokens WHERE expires_at > ?")
      .bind(Date.now()).first<{ c: number }>();
    const list = (apps.results ?? []).map((r) => {
      const row = r as Record<string, unknown>;
      return {
        client_id: String(row.client_id),
        name: String(row.name),
        owner_id: Number(row.owner_id),
        redirect_uris: parseRedirects(String(row.redirect_uris)),
        scopes: scopeNames(row.scope),
        created_at: String(row.created_at),
        status: String(row.status ?? "active")
      };
    });
    return json({ ts: new Date().toISOString(), total_apps: list.length, active_tokens: Number(tokens?.c ?? 0), apps: list });
  }

  return json({ error: "未找到接口" }, 404);
}

// ---------------- 请求日志（Workers Logs） ----------------
function maskIp(ip: string | null): string {
  if (!ip) return "-";
  if (ip.includes(":")) return ip.split(":").slice(0, 3).join(":") + "::*";
  const parts = ip.split(".");
  return parts.length === 4 ? `${parts[0]}.${parts[1]}.${parts[2]}.*` : ip;
}

// 仅用于日志展示：解出 token 里的用户名/邮箱，不做签名校验（鉴权仍由 getAuth 负责）
function tokenActor(request: Request): string {
  const auth = request.headers.get("Authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  if (!token) return "匿名";
  const seg = token.split(".")[1];
  if (!seg) return "已登录";
  try {
    const b64 = seg.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(seg.length / 4) * 4, "=");
    const payload = JSON.parse(decodeURIComponent(escape(atob(b64))));
    const who = payload.username || payload.email || "已登录";
    return payload.email && payload.username ? `${who}(${payload.email})` : String(who);
  } catch {
    return "已登录";
  }
}

// 查询串里的敏感参数不要进日志（例如 ?token=<JWT> 可被拿去冒充登录）
function safeSearch(url: URL): string {
  if (!url.search) return "";
  const params = new URLSearchParams(url.search);
  for (const key of ["token", "access_token", "cf_token", "code"]) {
    if (params.has(key)) params.set(key, "***");
  }
  return `?${params.toString()}`;
}

function logRequestLine(request: Request, status: number, ms: number) {
  if (request.method === "OPTIONS") return; // CORS 预检不记录，避免噪音
  const url = new URL(request.url);
  const ua = (request.headers.get("User-Agent") || "-").slice(0, 60);
  const rid = request.headers.get("X-Request-Id");
  const line =
    `[请求] ${request.method} ${url.pathname}${safeSearch(url)} ${status} ${ms}ms` +
    ` | ${tokenActor(request)} | ip=${maskIp(request.headers.get("CF-Connecting-IP"))}` +
    (rid ? ` | rid=${rid}` : "") + ` | ${ua}`;
  if (status >= 500) console.error(line);
  else if (status >= 400) console.warn(line);
  else console.log(line);
}

export default {
  async fetch(request: Request, env: Env) {
    const started = Date.now();
    try {
      const body = request.method === "POST"
        ? await request.clone().json<Record<string, unknown>>().catch(() => ({}))
        : {};
      const response = await handle(request, env);
      await recordActivity(env.DB, request, response, body, env);
      logRequestLine(request, response.status, Date.now() - started);
      return cors(response, request);
    } catch (error) {
      console.error(
        `[错误] ${request.method} ${new URL(request.url).pathname} 未捕获异常 ` +
        `${Date.now() - started}ms | ${error instanceof Error ? error.stack : String(error)}`
      );
      const msg = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      try {
        const p = new URL(request.url).pathname;
        await env.DB.prepare(
          "INSERT INTO activity_logs (actor_email, actor_username, action, action_detail, method, path, status) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?)"
        ).bind(null, null, "server_error", `500 ${msg}`, request.method, p, 500).run();
      } catch (logErr) {
        console.error("failed to record server_error log", logErr);
      }
      return cors(json({ error: "服务器内部错误" }, 500), request);
    }
  }
};
