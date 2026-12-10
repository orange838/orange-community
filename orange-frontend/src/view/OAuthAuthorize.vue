<template>
  <div class="page-container">
    <h2>🔐 授权登录</h2>
    <div v-if="loading">正在读取应用信息…</div>
    <div v-else-if="error" class="oauth-error">{{ error }}</div>
    <div v-else>
      <div class="oauth-card">
        <p><strong>{{ app.name }}</strong> 请求使用你的橙子社区账号登录</p>
        <p class="oauth-sub">将向该应用提供：用户名、邮箱（如有）、角色</p>
        <p class="oauth-sub">回调地址：{{ redirectUri }}</p>
      </div>
      <div v-if="!currentUser.token" class="oauth-actions">
        <p>你需要先登录橙子社区。</p>
        <button class="bind-btn" @click="goLogin">去登录</button>
      </div>
      <div v-else class="oauth-actions">
        <button class="bind-btn" :disabled="busy" @click="decide('allow')">{{ busy ? '处理中…' : '同意授权' }}</button>
        <button class="unbind-btn" :disabled="busy" @click="decide('deny')">拒绝</button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue'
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
.oauth-card { border: 1px solid rgba(255,153,0,.35); border-radius: 10px; padding: 16px; margin: 16px 0; background: rgba(255,153,0,.06); }
.oauth-sub { color: #9aa4b2; font-size: 13px; margin: 6px 0 0; word-break: break-all; }
.oauth-actions { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
.oauth-error { color: #ff6b6b; }
</style>
