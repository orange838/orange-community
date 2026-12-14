<template>
  <div :class="mode === 'page' ? 'page-wrap' : 'modal-overlay'" @mousedown.self="mode !== 'page' && handleClose()">
    <div :class="mode === 'page' ? 'page-card' : 'modal-content'">
      <router-link v-if="mode === 'page'" to="/" class="back-home">← 返回首页</router-link>
      <h2 class="modal-title">{{ resetMode ? '重置密码' : (isLogin ? '欢迎回来' : '注册账号') }}</h2>

      <form class="login-form" @submit.prevent="handleSubmit">
        
        <!-- ========== 登录模式：Tab 切换 ========== -->
        <template v-if="isLogin && !resetMode">
          <div class="login-tabs">
            <button type="button" :class="{ active: loginMethod === 'password' }" @click="loginMethod = 'password'">密码登录</button>
            <button type="button" :class="{ active: loginMethod === 'code' }" @click="loginMethod = 'code'">验证码登录</button>
          </div>

          <!-- 密码登录表单 -->
          <div v-if="loginMethod === 'password'">
            <div class="form-item">
              <label>账号/邮箱</label>
              <!-- 注意这里绑定的是 account -->
              <input type="text" placeholder="请输入用户名或邮箱" v-model="formData.account" />
            </div>
            <div class="form-item">
              <label>密码</label>
              <input type="password" placeholder="请输入密码" v-model="formData.password" />
            </div>
            <div class="forgot-link"><a href="javascript:void(0)" @click="goReset">忘记密码？</a></div>
          </div>

          <!-- 验证码登录表单 -->
          <div v-else>
            <div class="form-item">
              <label>邮箱</label>
              <!-- 注意这里绑定的是 email -->
              <input type="email" placeholder="请输入邮箱" v-model="formData.email" />
            </div>
            <div class="form-item code-item">
              <label>邮箱验证码</label>
              <div class="code-input-wrapper">
                <input type="text" placeholder="请输入验证码" v-model="formData.code" />
                <button type="button" class="code-btn" :disabled="countdown > 0 || loading" @click="sendCode">
                  {{ countdown > 0 ? `${countdown}秒后重试` : '获取验证码' }}
                </button>
              </div>
            </div>
          </div>
        </template>

        <!-- ========== 注册模式 ========== -->
        <template v-else-if="!isLogin && !resetMode">
          <div v-if="formData.invite" class="invite-tip">
            管理员邀请码用于免邮箱注册；拉新邀请码用于记录邀请来源，选填且用途不同。
          </div>
          <div v-if="!formData.invite" class="form-item">
            <label>邮箱</label>
            <input type="email" placeholder="请输入邮箱地址" v-model="formData.email" />
          </div>
          <div class="form-item">
            <label>拉新邀请码（选填）</label>
            <input
              type="text"
              autocomplete="off"
              maxlength="6"
              placeholder="输入好友分享的邀请码"
              v-model="formData.referralCode"
            />
            <p v-if="referralCodeStatus" class="referral-validation" :class="`referral-validation-${referralCodeStatus}`">
              {{ referralCodeStatusText }}
            </p>
          </div>
          <div class="form-item">
            <label>用户名</label>
            <input type="text" maxlength="20" placeholder="请输入用户名（最多 20 个字符）" v-model="formData.username" />
          </div>
          <div class="form-item">
            <label>密码</label>
            <input type="password" placeholder="至少 8 位，含大写字母、小写字母和数字" v-model="formData.password" />
            <p class="password-hint">至少 8 位，并同时包含大写字母、小写字母和数字。</p>
          </div>
          <div class="form-item">
            <label>确认密码</label>
            <input type="password" placeholder="请再次输入密码" v-model="formData.confirmPassword" />
          </div>
          <div class="form-item code-item" v-if="!formData.invite">
            <label>邮箱验证码</label>
            <div class="code-input-wrapper">
              <input type="text" placeholder="请输入验证码" v-model="formData.code" />
              <button type="button" class="code-btn" :disabled="countdown > 0 || loading" @click="sendCode">
                {{ countdown > 0 ? `${countdown}秒后重试` : '获取验证码' }}
              </button>
            </div>
          </div>
        </template>

        <!-- ========== 重置密码模式 ========== -->
        <template v-if="resetMode">
          <p class="reset-tip">
            请输入已绑定的邮箱，通过验证码重置密码。免邮箱注册的账号需先登录并绑定邮箱。
          </p>
          <div class="form-item">
            <label>邮箱</label>
            <input type="email" placeholder="请输入注册邮箱" v-model="formData.email" />
          </div>
          <div class="form-item code-item">
            <label>邮箱验证码</label>
            <div class="code-input-wrapper">
              <input type="text" placeholder="请输入验证码" v-model="formData.code" />
              <button type="button" class="code-btn" :disabled="countdown > 0 || loading" @click="sendCode">
                {{ countdown > 0 ? `${countdown}秒后重试` : '获取验证码' }}
              </button>
            </div>
          </div>
          <div class="form-item">
            <label>新密码</label>
            <input type="password" placeholder="至少 8 位，含大写字母、小写字母和数字" v-model="formData.password" />
            <p class="password-hint">至少 8 位，并同时包含大写字母、小写字母和数字。</p>
          </div>
          <div class="form-item">
            <label>确认新密码</label>
            <input type="password" placeholder="请再次输入新密码" v-model="formData.confirmPassword" />
          </div>
        </template>

        <!-- PlayCaptcha 娃娃机人机验证（获取验证码前必须通过） -->
        <!-- Turnstile 人机验证 -->
        <div class="form-item turnstile-item">
          <label>人机验证</label>
          <div v-if="resetMode" ref="turnstileContainerReset"></div>
          <div v-else-if="isLogin" ref="turnstileContainerLogin"></div>
          <div v-else ref="turnstileContainerRegister"></div>
          <p class="turnstile-hint" v-if="turnstileError">{{ turnstileError }}</p>
        </div>

        <!-- 提交按钮 -->
        <button type="submit" class="submit-btn" :disabled="loading || !currentTurnstileToken">
          {{ loading ? '处理中...' : (resetMode ? '重置密码' : (isLogin ? '登 录' : '注 册')) }}
        </button>
      </form>

      <div v-if="isLogin && !resetMode" class="github-login">
        <div class="divider"><span>或</span></div>
        <button type="button" class="github-btn" @click="githubLogin">
          <svg class="github-icon" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>
          使用 GitHub 登录
        </button>
        <button type="button" class="github-btn" style="margin-top:10px" @click="cpoauthLogin">
          <span class="cp-tag">CP</span> 使用 CP OAuth 登录
        </button>
      </div>

      <div class="modal-footer">
        <span v-if="resetMode">想起来了？<a href="javascript:void(0)" @click="backToLogin">返回登录</a></span>
        <span v-else-if="isLogin">还没有账号？<a href="javascript:void(0)" @click="switchMode(false)">立即注册</a></span>
        <span v-else>已有账号？<a href="javascript:void(0)" @click="switchMode(true)">立即登录</a></span>
      </div>
      
      <div v-if="mode !== 'page'" class="close-btn" @click="handleClose">×</div>
    </div>
  </div>
</template>

<script setup>
import { reportClientEvent } from '../lib/clientLog'
import { ref, reactive, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import { currentUser } from '../store'
import { useRoute, useRouter } from 'vue-router'

const router = useRouter()


const props = defineProps({ 
  isLogin: { type: Boolean, default: true },
  mode: { type: String, default: 'modal' } // 'modal' 弹窗 | 'page' 独立页
})
const emit = defineEmits(['close', 'update:isLogin'])

// 统一表单数据对象
const formData = reactive({ 
  email: '',      // 用于：验证码登录、注册
  account: '',    // 用于：密码登录
  username: '',   // 用于：注册
  password: '',   // 用于：登录/注册
  confirmPassword: '', // 用于：注册确认
  code: '',       // 用于：验证码
  invite: '',     // 用于：无邮箱邀请注册
  referralCode: '' // 用于：普通邮箱注册的拉新归因
})

// 从路由 query（hash 路由）或 document query 读取邀请码（通过邀请链接打开时自动预填）
const route = useRoute()
const getQueryParam = (key) => {
  try {
    const fromRoute = route?.query?.[key]
    if (fromRoute) return String(fromRoute)
    const params = new URLSearchParams(window.location.search)
    return params.get(key) || ''
  } catch {
    return ''
  }
}
const getInviteFromUrl = () => getQueryParam('invite')
const getReferralFromUrl = () => getQueryParam('ref')

const countdown = ref(0)
const loading = ref(false)
const referralCodeStatus = ref('')
const referralCodeStatusText = computed(() => ({
  checking: '正在验证邀请码…',
  valid: '邀请码有效',
  invalid: '邀请码无效或已失效',
  invalid_format: '邀请码必须为 6 位，且同时包含字母和数字',
  error: '暂时无法验证邀请码，提交注册时会再次校验'
}[referralCodeStatus.value] || ''))
let referralValidationTimer = null
let referralValidationRequest = 0

const githubLogin = () => {
  window.location.href = `${import.meta.env.VITE_API_URL}/api/auth/github?mode=login`
}

const cpoauthLogin = () => {
  window.location.href = `${import.meta.env.VITE_API_URL}/api/auth/cpoauth?mode=login`
}
const loginMethod = ref('password') 
let timer = null

watch(() => formData.referralCode, (value) => {
  if (referralValidationTimer) clearTimeout(referralValidationTimer)
  const requestId = ++referralValidationRequest
  const code = value.trim()
  if (!code) {
    referralCodeStatus.value = ''
    return
  }
  if (!/^(?=.*[A-Za-z])(?=.*\d)[A-Za-z0-9]{6}$/.test(code)) {
    referralCodeStatus.value = 'invalid_format'
    return
  }

  referralCodeStatus.value = 'checking'
  referralValidationTimer = setTimeout(async () => {
    try {
      const response = await fetch(`${import.meta.env.VITE_API_URL}/api/referral-code/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ referral_code: code })
      })
      const result = await response.json()
      if (requestId !== referralValidationRequest) return
      if (!response.ok) throw new Error(result.error || '邀请码验证失败')
      referralCodeStatus.value = result.valid ? 'valid' : 'invalid'
    } catch {
      if (requestId === referralValidationRequest) referralCodeStatus.value = 'error'
    }
  }, 300)
})

// --- Turnstile 相关状态 ---
const turnstileContainerLogin = ref(null)
const turnstileContainerRegister = ref(null)
const turnstileContainerReset = ref(null)
const resetMode = ref(false)   // 忘记密码模式

const currentTurnstileToken = ref('')
const turnstileError = ref('')
let turnstileTimeout = null
let turnstileWaitInterval = null
let turnstileLoadTimeout = null
let turnstileWidgetId = null

// --- Toast 提示逻辑 (使用 window.dispatchEvent 触发自定义事件) ---
// 这样就不需要在这个组件里 import Toast 组件了，解耦更干净
const showToast = (msg, type = 'success') => {
  window.dispatchEvent(new CustomEvent('show-toast', { detail: { msg, type } }))
}

// --- 核心逻辑 ---

const switchMode = (toLogin) => {
  // 切换时清空表单，防止数据残留
  Object.assign(formData, { email: '', account: '', username: '', password: '', confirmPassword: '', code: '', invite: getInviteFromUrl() })
  formData.referralCode = ''
  currentTurnstileToken.value = ''
  turnstileError.value = ''
  loginMethod.value = 'password' 
  resetMode.value = false
  if (turnstileTimeout) clearTimeout(turnstileTimeout)
  clearTurnstileWidget()
  emit('update:isLogin', toLogin)
}

const goReset = () => {
  Object.assign(formData, { email: '', account: '', username: '', password: '', confirmPassword: '', code: '' })
  formData.referralCode = ''
  currentTurnstileToken.value = ''
  turnstileError.value = ''
  resetMode.value = true
  clearTurnstileWidget()
}

const backToLogin = () => {
  resetMode.value = false
  Object.assign(formData, { email: '', account: '', username: '', password: '', confirmPassword: '', code: '' })
  formData.referralCode = ''
  currentTurnstileToken.value = ''
  turnstileError.value = ''
  clearTurnstileWidget()
  emit('update:isLogin', true)
}

const handleClose = () => {
  if (props.mode === 'page') {
    // 页面模式：登录/注册成功后返回上一页或首页
    if (window.history.length > 1) router.back()
    else router.push('/')
  } else {
    emit('close')
  }
}
const meetsPasswordRule = (password) =>
  password.length >= 8 && /[A-Z]/.test(password) && /[a-z]/.test(password) && /\d/.test(password)

const clearTurnstileWidget = () => {
  if (turnstileTimeout) {
    clearTimeout(turnstileTimeout)
    turnstileTimeout = null
  }
  if (turnstileWaitInterval) {
    clearInterval(turnstileWaitInterval)
    turnstileWaitInterval = null
  }
  if (turnstileLoadTimeout) {
    clearTimeout(turnstileLoadTimeout)
    turnstileLoadTimeout = null
  }
  if (turnstileWidgetId !== null && window.turnstile?.remove) {
    window.turnstile.remove(turnstileWidgetId)
    turnstileWidgetId = null
  }
}

const getTurnstileErrorCode = (error) => {
  if (typeof error === 'string' || typeof error === 'number') return String(error)
  if (error && typeof error === 'object') {
    if ('code' in error) return String(error.code)
    if ('errorCode' in error) return String(error.errorCode)
  }
  return '未知'
}

const showTurnstileError = (error, message) => {
  const code = getTurnstileErrorCode(error)
  console.error('Turnstile error:', { code, error, hostname: window.location.hostname })
  const errorMessages = {
    '110100': 'Turnstile site key 无效，请联系管理员',
    '110110': 'Turnstile site key 不存在，请联系管理员',
    '110200': '当前访问域名未获 Turnstile 授权，请联系管理员',
    '110600': '人机验证超时，请重试；如果持续失败，请检查设备时间和网络',
    '110620': '人机验证交互超时，请重新操作验证',
    '200100': '设备时间或浏览器缓存异常，请校准时间并刷新页面',
    '200500': '验证服务加载失败，请检查网络是否拦截 challenges.cloudflare.com',
    '400020': 'Turnstile site key 无效，请联系管理员',
    '400070': 'Turnstile site key 已停用，请联系管理员',
  }
  let detail = errorMessages[code]
  if (!detail && code.startsWith('300')) {
    detail = 'Cloudflare 通用挑战失败，请更新浏览器并关闭 VPN、代理或广告拦截后重试'
  }
  if (!detail && code.startsWith('600')) {
    detail = '验证环境未通过 Cloudflare 风险检查，请使用最新版 Chrome/系统浏览器，关闭 VPN 或广告拦截后重试'
  }
  reportClientEvent('turnstile_error', {
    message: `Turnstile ${code}`,
    detail: `${message} | hostname=${window.location.hostname} | env=${navigator.userAgent}`,
    url: window.location.href
  })
  turnstileError.value = `${detail || message}（错误码：${code}）`
  currentTurnstileToken.value = ''
}

const renderTurnstile = () => {
  const container = resetMode.value
    ? turnstileContainerReset.value
    : (props.isLogin ? turnstileContainerLogin.value : turnstileContainerRegister.value)
  if (!container) return

  clearTurnstileWidget()
  currentTurnstileToken.value = ''
  turnstileError.value = ''

  const hasSiteKey = Boolean(import.meta.env.VITE_CF_SITE_KEY)

  if (!hasSiteKey) {
    turnstileError.value = '未配置 Turnstile site key，无法渲染人机验证组件。'
    return
  }

  turnstileWaitInterval = setInterval(() => {
    if (window.turnstile) {
      clearInterval(turnstileWaitInterval)
      turnstileWaitInterval = null
      if (turnstileLoadTimeout) {
        clearTimeout(turnstileLoadTimeout)
        turnstileLoadTimeout = null
      }
      turnstileTimeout = setTimeout(() => {
        try {
          turnstileWidgetId = window.turnstile.render(container, {
            sitekey: import.meta.env.VITE_CF_SITE_KEY,
            action: resetMode.value ? 'reset' : (props.isLogin ? 'login' : 'register'),
            callback: (token) => {
              currentTurnstileToken.value = token
              turnstileError.value = ''
            },
            'error-callback': (err) => {
              showTurnstileError(err, '人机验证加载失败，请检查网络、浏览器拦截或 Turnstile 配置')
            },
            'expired-callback': () => {
              showTurnstileError('token-expired', '人机验证已过期，请重新验证')
            },
            'timeout-callback': () => {
              showTurnstileError('challenge-timeout', '人机验证超时，请重试')
            }
          })
        } catch (e) {
          showTurnstileError(e, '人机验证组件初始化失败，请刷新页面重试')
        }
      }, 100)
    }
  }, 100)
  turnstileLoadTimeout = setTimeout(() => {
    if (turnstileWaitInterval) {
      clearInterval(turnstileWaitInterval)
      turnstileWaitInterval = null
      showTurnstileError('script-not-loaded', '人机验证脚本加载失败，请检查网络或浏览器拦截')
    }
  }, 10000)
}

watch(() => props.isLogin, () => setTimeout(() => renderTurnstile(), 50))
watch(resetMode, () => setTimeout(() => renderTurnstile(), 50))
// ESC 关闭（给弹窗多一条退路）
const onKeydown = (e) => {
  if (e.key === 'Escape') handleClose()
}

// ---- 表单草稿：跳转 /captcha 前保存，返回后恢复（避免已填内容丢失）----
const DRAFT_KEY = 'login_draft'
let loginSucceeded = false
const saveDraft = () => {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({
      form: { ...formData },
      loginMethod: loginMethod.value,
      resetMode: resetMode.value
    }))
  } catch (e) { /* 忽略 */ }
}
const restoreDraft = () => {
  let raw = null
  try { raw = sessionStorage.getItem(DRAFT_KEY) } catch (e) { return }
  if (!raw) return
  try {
    const d = JSON.parse(raw)
    if (d.form) Object.assign(formData, d.form)
    if (d.loginMethod) loginMethod.value = d.loginMethod
    if (typeof d.resetMode === 'boolean') resetMode.value = d.resetMode
  } catch (e) { /* 忽略 */ }
  try { sessionStorage.removeItem(DRAFT_KEY) } catch (e) { /* 忽略 */ }
}

onMounted(() => {
  // 从 /captcha 返回时先恢复表单草稿，再做其它初始化
  restoreDraft()
  renderTurnstile()
  const invite = getInviteFromUrl()
  const referralCode = getReferralFromUrl()
  if (referralCode) formData.referralCode = referralCode
  if (invite) {
    formData.invite = invite
    // 通过邀请链接打开：引导到注册模式
    if (props.isLogin) emit('update:isLogin', false)
  } else if (referralCode && props.isLogin) {
    emit('update:isLogin', false)
  }
  window.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  if (referralValidationTimer) clearTimeout(referralValidationTimer)
  referralValidationRequest++
  // 去抓娃娃验证时再存一次草稿（兼容任何原因导致的重建），登录成功后不存
  if (!loginSucceeded && router.currentRoute.value.path === '/captcha') saveDraft()
  clearTurnstileWidget()
  window.removeEventListener('keydown', onKeydown)
})

// 【修复重点】发送验证码逻辑
const sendCode = async () => {
  // 1. 确定目标邮箱：无论是"验证码登录"还是"注册"，用的都是 formData.email
  const targetEmail = formData.email
  
  // 2. 校验邮箱格式
  const emailReg = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  if (!targetEmail || !emailReg.test(targetEmail)) {
    showToast('请输入正确的邮箱地址！', 'error')
    return
  }

  // 获取验证码前必须完成 PlayCaptcha 娃娃机人机验证
  // 获取验证码前必须完成 PlayCaptcha 娃娃机验证（跳转单独页 /captcha 完成，10 分钟内有效）
  const captchaTs = Number(localStorage.getItem('captcha_verified') || 0)
  if (Date.now() - captchaTs > 10 * 60 * 1000) {
    showToast('请先完成抓娃娃人机验证！', 'error')
    if (props.mode !== 'page') handleClose()  // 弹窗模式先关闭，页面模式直接跳转
    // 跳转前保存表单草稿，返回 /login 后恢复，避免已填内容丢失
    saveDraft()
    router.push('/captcha')
    return
  }
  // 同时需要 Turnstile 人机验证通过
  if (!currentTurnstileToken.value) {
    showToast('请先完成人机验证！', 'error')
    return
  }

  loading.value = true
  try {
    const response = await fetch(`${import.meta.env.VITE_API_URL}/api/send-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ 
        email: targetEmail,
        type: resetMode.value ? 'reset' : (props.isLogin ? 'login' : 'register'),
        cf_token: currentTurnstileToken.value
      })
    })
    const result = await response.json()

    if (response.ok) {
      showToast('验证码已发送，请查收邮箱！', 'success')
      countdown.value = 60
      timer = setInterval(() => {
        countdown.value--
        if (countdown.value <= 0) clearInterval(timer)
      }, 1000)
    } else {
      showToast(result.error || '发送失败', 'error')
    }
  } catch (e) {
    showToast('网络错误，请检查后端服务', 'error')
  } finally {
    loading.value = false
  }
}

// 【修复重点】提交表单逻辑
const handleSubmit = async () => {
  // 0. 重置密码模式
  if (resetMode.value) {
    if (!formData.email || !formData.code) {
      showToast('请输入邮箱和验证码！', 'error')
      return
    }
    if (!formData.password || formData.password !== formData.confirmPassword) {
      showToast('两次输入的密码不一致！', 'error')
      return
    }
    if (!meetsPasswordRule(formData.password)) {
      showToast('密码至少 8 位，并同时包含大写字母、小写字母和数字', 'error')
      return
    }
    if (!currentTurnstileToken.value) {
      showToast('请完成人机验证！', 'error')
      return
    }
    loading.value = true
    try {
      const response = await fetch(`${import.meta.env.VITE_API_URL}/api/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cf_token: currentTurnstileToken.value,
          email: formData.email,
          code: formData.code,
          new_password: formData.password
        })
      })
      const result = await response.json()
      if (response.ok) {
        showToast(result.message || '密码已重置', 'success')
        setTimeout(() => backToLogin(), 1200)
      } else {
        showToast(result.error || '重置失败', 'error')
        if (window.turnstile && turnstileContainerReset.value) {
          window.turnstile.reset(turnstileContainerReset.value)
        }
        currentTurnstileToken.value = ''
      }
    } catch (e) {
      showToast('网络异常，请稍后再试', 'error')
    } finally {
      loading.value = false
    }
    return
  }

  // 1. 注册时的校验
  const hasInvite = Boolean(formData.invite.trim())
  if (!props.isLogin) {
    if (formData.password !== formData.confirmPassword) {
      showToast('两次输入的密码不一致！', 'error')
      return
    }
    if (!meetsPasswordRule(formData.password)) {
      showToast('密码至少 8 位，并同时包含大写字母、小写字母和数字', 'error')
      return
    }
    const username = formData.username.trim()
    if (!username || Array.from(username).length > 20) {
      showToast('用户名不能为空且不能超过 20 个字符', 'error')
      return
    }
    if (hasInvite) {
      if (!formData.username || !formData.password) {
        showToast('请填写用户名和密码！', 'error')
        return
      }
    } else {
      if (!formData.username || !formData.password || !formData.email || !formData.code) {
        showToast('请完整填写注册信息！', 'error')
        return
      }
    }
  }

  // 2. 登录时的校验
  if (props.isLogin) {
    if (loginMethod.value === 'password') {
      // 密码登录：校验 account
      if (!formData.account || !formData.password) {
        showToast('请输入账号和密码！', 'error')
        return
      }
    } else {
      // 验证码登录：校验 email
      if (!formData.email || !formData.code) {
        showToast('请输入邮箱和验证码！', 'error')
        return
      }
    }
  }

  // 3. 人机验证校验
  if (!currentTurnstileToken.value) {
    showToast('请完成人机验证！', 'error')
    return
  }
  
  loading.value = true
  try {
    const url = props.isLogin 
      ? `${import.meta.env.VITE_API_URL}/api/login` 
      : hasInvite
        ? `${import.meta.env.VITE_API_URL}/api/register/invite`
        : `${import.meta.env.VITE_API_URL}/api/register`

    const body = { cf_token: currentTurnstileToken.value }

    // 根据模式填充不同的数据
    if (props.isLogin) {
        body.method = loginMethod.value
        if (loginMethod.value === 'password') {
            body.account = formData.account
            body.password = formData.password
        } else {
            body.email = formData.email
            body.code = formData.code
        }
    } else {
        // 注册模式（支持邀请码；有邀请码时邮箱选填）
        body.invite = formData.invite
        body.username = formData.username
        body.password = formData.password
        body.email = formData.email
        body.code = formData.code
        body.referral_code = formData.referralCode.trim()
    }

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    const result = await response.json()

    if (response.ok) {
      showToast(result.message, 'success')

      // 【关键】登录成功，保存用户信息
      loginSucceeded = true
      try { sessionStorage.removeItem(DRAFT_KEY) } catch (e) { /* 忽略 */ }
      if (result.user) {
        currentUser.setInfo({ ...result.user, token: result.token })
      }

      setTimeout(() => {
        handleClose()
        if (result.password_update_reminder) {
          window.dispatchEvent(new CustomEvent('show-alert', {
            detail: {
              title: '密码安全提醒',
              msg: '你的密码不符合当前安全规则（至少 8 位，且同时包含大写字母、小写字母和数字）。建议尽快重置密码。此提醒不会限制账号使用。'
            }
          }))
        }
      }, 1500)
    } else {
      showToast(result.error || '操作失败', 'error')
      // 失败重置 Turnstile
      if (window.turnstile) {
        const container = resetMode.value
          ? turnstileContainerReset.value
          : (props.isLogin ? turnstileContainerLogin.value : turnstileContainerRegister.value)
        if (container) window.turnstile.reset(container)
        currentTurnstileToken.value = ''
      }
    }
  } catch (e) {
    showToast('网络异常，请稍后再试', 'error')
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
.page-wrap { width: 100%; display: flex; justify-content: center; align-items: flex-start; padding: 0; box-sizing: border-box; background: transparent; }
.page-card { background: #fff; width: 420px; max-width: 100%; margin: 0 auto; padding: 26px 28px 20px; border-radius: 12px; box-shadow: 0 4px 20px rgba(0,0,0,0.08); box-sizing: border-box; }
/* 页面模式：压缩间距，保证在内容区高度内尽量完整显示 */
.page-wrap .modal-title { font-size: 20px; margin-bottom: 18px; }
.back-home { display: inline-block; margin-bottom: 8px; color: #909399; font-size: 13px; text-decoration: none; }
.back-home:hover { color: #ff9900; }
.page-wrap .form-item { margin-bottom: 14px; }
.page-wrap .modal-footer { margin-top: 14px; }
.page-wrap .github-login { margin-top: 12px; }
.modal-overlay { position: fixed; top: 0; left: 0; right: 0; bottom: 0; background-color: rgba(0, 0, 0, 0.5); display: flex; justify-content: center; align-items: center; z-index: 1000;
  /* 小屏/怪比例下留出边距，并允许遮罩层自身滚动 */
  padding: 16px; box-sizing: border-box; overflow-y: auto; }
.modal-content { background: #fff; width: 420px; max-width: 100%; padding: 40px; border-radius: 8px; box-shadow: 0 4px 12px rgba(0,0,0,0.15); position: relative; box-sizing: border-box;
  /* 高度超限时内部滚动，保证右上角关闭按钮始终可见 */
  max-height: calc(100vh - 32px); max-height: calc(100dvh - 32px); overflow-y: auto; -webkit-overflow-scrolling: touch; }
.modal-title { text-align: center; color: #333; margin-bottom: 30px; font-size: 24px; }
.form-item { margin-bottom: 20px; }
.form-item label { display: block; margin-bottom: 8px; color: #606266; font-size: 14px; }
.form-item input { width: 100%; padding: 10px; border: 1px solid #dcdfe6; border-radius: 4px; box-sizing: border-box; outline: none; }
.form-item input:focus { border-color: #ff9900; }
.referral-validation { margin: 6px 0 0; font-size: 12px; }
.referral-validation-checking { color: #909399; }
.referral-validation-valid { color: #67c23a; }
.referral-validation-invalid,
.referral-validation-invalid_format,
.referral-validation-error { color: #f56c6c; }
.invite-tip { margin-bottom: 20px; padding: 10px 12px; background: #f0f9eb; color: #67c23a; border-radius: 4px; font-size: 13px; }
.reset-tip { margin-bottom: 20px; padding: 10px 12px; background: #fff7e6; color: #b26a00; border-radius: 4px; font-size: 13px; }
.forgot-link { text-align: right; margin: -8px 0 16px; }
.forgot-link a { color: #ff9900; text-decoration: none; font-size: 13px; cursor: pointer; }
.forgot-link a:hover { text-decoration: underline; }

.login-tabs { display: flex; gap: 10px; margin-bottom: 20px; }
.login-tabs button { flex: 1; padding: 10px; border: 1px solid #dcdfe6; border-radius: 4px; background: #fff; cursor: pointer; font-size: 14px; transition: all 0.3s; }
.login-tabs button.active { background-color: #ff9900; color: #fff; border-color: #ff9900; }

.code-input-wrapper { display: flex; gap: 10px; }
.code-input-wrapper input { flex: 1; }
.code-btn { padding: 0 15px; background-color: #f4f4f5; border: 1px solid #dcdfe6; border-radius: 4px; color: #606266; cursor: pointer; white-space: nowrap; font-size: 14px; transition: all 0.3s; }
.code-btn:hover:not(:disabled) { color: #ff9900; border-color: #ff9900; }
.code-btn:disabled { cursor: not-allowed; color: #c0c4cc; background-color: #f5f7fa; }

.turnstile-item { margin-bottom: 20px; }
.turnstile-hint { color: #f56c6c; font-size: 12px; margin-top: 5px; }
.password-hint { color: #909399; font-size: 12px; margin-top: 4px; }

.submit-btn { width: 100%; padding: 12px; background-color: #ff9900; color: #fff; border: none; border-radius: 4px; font-size: 16px; cursor: pointer; margin-top: 10px; }
.submit-btn:hover:not(:disabled) { background-color: #e68a00; }
.submit-btn:disabled { background-color: #f2f3f5; color: #a8abb2; cursor: not-allowed; }

.github-login { margin-top: 16px; }
.divider { display: flex; align-items: center; gap: 12px; color: #c0c4cc; font-size: 13px; margin-bottom: 14px; }
.divider::before, .divider::after { content: ""; flex: 1; height: 1px; background: #e4e7ed; }
.github-btn { width: 100%; padding: 11px; display: flex; align-items: center; justify-content: center; gap: 8px; background: #fff; color: #333; border: 1px solid #dcdfe6; border-radius: 4px; font-size: 15px; cursor: pointer; transition: all 0.3s; }
.github-btn:hover { border-color: #333; color: #000; background: #f6f8fa; }
.github-icon { width: 20px; height: 20px; }
.cp-tag { width: 20px; height: 20px; display: inline-flex; align-items: center; justify-content: center; background: #0a66c2; color: #fff; border-radius: 4px; font-size: 11px; font-weight: 700; }

.modal-footer { text-align: center; margin-top: 20px; font-size: 14px; color: #909399; }
.modal-footer a { color: #ff9900; text-decoration: none; cursor: pointer; }
.modal-footer a:hover { text-decoration: underline; }
.close-btn { position: absolute; top: 15px; right: 20px; font-size: 24px; color: #909399; cursor: pointer; line-height: 1; }
.close-btn:hover { color: #333; }

/* 窄屏/矮屏适配：压缩内边距与标题，避免弹窗贴满整屏 */
@media (max-width: 480px), (max-height: 620px) {
  .modal-content { padding: 28px 20px; }
  .modal-title { font-size: 20px; margin-bottom: 20px; }
  .close-btn { top: 10px; right: 14px; }
}
</style>