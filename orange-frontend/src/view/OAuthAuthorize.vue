<template>
  <div class="auth-page">
    <div class="auth-card">
      <router-link to="/" class="back-link">← 返回首页</router-link>

      <div v-if="loading" class="state-box">正在读取应用信息…</div>

      <div v-else-if="error" class="state-box">
        <p class="state-title">无法继续授权</p>
        <p class="state-text">{{ error }}</p>
        <button v-if="redirectUri" class="btn btn-plain" @click="denyOut">返回应用</button>
      </div>

      <template v-else>
        <div class="auth-head">
          <div class="app-avatar">{{ initial }}</div>
          <div class="auth-title">
            <h3>{{ app.name }}</h3>
            <p class="auth-sub">请求使用你的橙子社区账号登录</p>
          </div>
        </div>

        <div class="scope-block">
          <p class="scope-label">授权后，该应用可读取</p>
          <ul class="scope-list">
            <li v-for="s in scopeItems" :key="s.key">
              <span class="tick">✓</span>
              <span class="scope-text">
                <strong>{{ s.label }}</strong>
                <em v-if="s.desc">{{ s.desc }}</em>
              </span>
            </li>
          </ul>
          <p class="scope-foot">不会读取密码，也不会代为发帖或修改资料。</p>
        </div>

        <div v-if="!currentUser.token" class="auth-foot">
          <p class="foot-tip">你需要先用橙子社区账号登录，才能继续授权。</p>
          <button class="btn btn-primary" @click="goLogin">去登录</button>
          <button class="btn btn-plain" @click="denyOut">取消并返回</button>
        </div>

        <div v-else class="auth-foot">
          <p class="foot-tip">当前账号：<strong>{{ currentUser.info?.username }}</strong></p>
          <button class="btn btn-primary" :disabled="busy" @click="decide('allow')">
            {{ busy ? '处理中…' : '同意并授权' }}
          </button>
          <button class="btn btn-plain" :disabled="busy" @click="decide('deny')">拒绝</button>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { currentUser } from '../store'

const API = 'https://api.cslblog.dpdns.org'
const route = useRoute()
const loading = ref(true)
const error = ref('')
const app = ref({ name: '' })
const busy = ref(false)
const clientId = String(route.query.client_id || '')
const redirectUri = String(route.query.redirect_uri || '')
const state = String(route.query.state || '')

const initial = computed(() => (app.value.name || '应').slice(0, 1).toUpperCase())
const scopeItems = computed(() => {
  const cat = app.value.scope_catalog
  if (Array.isArray(cat) && cat.length) return cat
  return [{ key: 'profile', label: '用户名与用户 ID', desc: '用于在第三方站点显示你是谁' }]
})

onMounted(async () => {
  if (!clientId || !redirectUri) { error.value = '缺少 client_id 或 redirect_uri'; loading.value = false; return }
  try {
    const r = await fetch(`${API}/api/oauth/app-info?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}`)
    const d = await r.json()
    if (!r.ok) { error.value = d.error || '应用不存在'; loading.value = false; return }
    if (!d.redirect_ok) { error.value = '回调地址与应用登记的不一致，已阻止授权'; loading.value = false; return }
    app.value = d
  } catch {
    error.value = '网络异常，无法读取应用信息'
  } finally {
    loading.value = false
  }
})

function goLogin() {
  const here = `/#/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(state)}`
  location.href = `/#/login?next=${encodeURIComponent(here)}`
}

// 取消/拒绝：直接带 access_denied 回到应用，不用再点第二遍
function denyOut() {
  if (!redirectUri) { location.href = '/'; return }
  try {
    const u = new URL(redirectUri)
    u.searchParams.set('error', 'access_denied')
    if (state) u.searchParams.set('state', state)
    location.href = u.toString()
  } catch {
    location.href = '/'
  }
}

async function decide(decision) {
  busy.value = true
  try {
    const r = await fetch(`${API}/api/oauth/authorize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: `Bearer ${currentUser.token}` },
      body: JSON.stringify({ client_id: clientId, redirect_uri: redirectUri, state, decision })
    })
    const d = await r.json()
    if (!r.ok) { error.value = d.error || '授权失败'; busy.value = false; return }
    location.href = d.redirect
  } catch {
    error.value = '网络异常，授权未完成'
    busy.value = false
  }
}
</script>

<style scoped>
.auth-page { min-height: 100%; display: flex; justify-content: center; align-items: flex-start; padding: 8px 4px 24px; }
.auth-card {
  width: 480px; max-width: 100%; background: #fff; border-radius: 12px;
  box-shadow: 0 4px 20px rgba(0, 0, 0, .08); padding: 26px 28px 22px;
}
.back-link { display: inline-block; margin-bottom: 14px; color: #909399; font-size: 13px; text-decoration: none; }
.back-link:hover { color: #ff9900; }

.auth-head { display: flex; gap: 14px; align-items: center; padding-bottom: 16px; border-bottom: 1px solid #f0f2f5; }
.app-avatar {
  flex: 0 0 auto; width: 52px; height: 52px; border-radius: 12px; display: flex; align-items: center; justify-content: center;
  background: linear-gradient(135deg, #ffb25e, #ff9900); color: #fff; font-size: 22px; font-weight: 700;
  box-shadow: 0 6px 16px rgba(255, 153, 0, .28);
}
.auth-title h3 { margin: 0 0 4px; font-size: 18px; color: #303133; word-break: break-all; }
.auth-sub { margin: 0; font-size: 13px; color: #909399; }

.scope-block { margin: 18px 0 14px; }
.scope-label { margin: 0 0 8px; font-size: 13px; color: #606266; }
.scope-list { list-style: none; padding: 0; margin: 0; }
.scope-list li { display: flex; align-items: center; gap: 8px; padding: 7px 10px; margin-bottom: 6px; font-size: 14px; color: #303133; background: #fafbfc; border: 1px solid #f0f2f5; border-radius: 8px; }
.tick { color: #67c23a; font-weight: 700; }
.scope-foot { margin: 8px 0 0; font-size: 12px; color: #a8abb2; }

.scope-text { display: flex; flex-direction: column; gap: 2px; }
.scope-text strong { font-size: 14px; font-weight: 600; color: #303133; }
.scope-text em { font-style: normal; font-size: 12px; color: #a8abb2; }

.auth-foot { margin-top: 18px; }
.foot-tip { margin: 0 0 12px; font-size: 13px; color: #606266; }
.foot-tip strong { color: #ff9900; }

.btn { display: inline-flex; align-items: center; justify-content: center; width: 100%; padding: 12px; border-radius: 6px; font-size: 15px; cursor: pointer; transition: all .2s; margin-bottom: 10px; }
.btn-primary { background: #ff9900; border: 1px solid #ff9900; color: #fff; }
.btn-primary:hover:not(:disabled) { background: #e68a00; border-color: #e68a00; }
.btn-primary:disabled { background: #f2f3f5; color: #a8abb2; border-color: #f2f3f5; cursor: not-allowed; }
.btn-plain { background: #fff; border: 1px solid #dcdfe6; color: #606266; }
.btn-plain:hover { border-color: #ff9900; color: #ff9900; }

.state-box { padding: 24px 4px; color: #606266; font-size: 14px; }
.state-title { margin: 0 0 6px; font-size: 15px; font-weight: 600; color: #f56c6c; }
.state-text { margin: 0 0 16px; color: #606266; }
</style>
