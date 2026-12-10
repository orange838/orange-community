<template>
  <div class="page-container">
    <h2>🧩 我的授权应用</h2>
    <p class="dev-sub">注册账号即可创建。应用通过 OAuth 2.0 让第三方站点用你的橙子社区账号登录。</p>

    <div v-if="!currentUser.token" class="dev-warn">
      需要先登录。<button class="bind-btn" @click="location.href='/#/login'">去登录</button>
    </div>

    <template v-else>
      <section class="dev-form">
        <h3>新建应用</h3>
        <input v-model="form.name" placeholder="应用名称（1-40 字）" maxlength="40" />
        <textarea v-model="form.redirects" rows="3" placeholder="回调地址，每行一个，必须以 https:// 开头"></textarea>
        <button class="bind-btn" :disabled="creating" @click="createApp">{{ creating ? '创建中…' : '创建应用' }}</button>
        <p v-if="formError" class="dev-error">{{ formError }}</p>
      </section>

      <div v-if="newSecret" class="dev-secret">
        <p><strong>请立即保存 client_secret，它只会显示这一次：</strong></p>
        <code>{{ newSecret.client_id }}</code>
        <code>{{ newSecret.client_secret }}</code>
        <button class="bind-btn" @click="copySecret">复制</button>
        <button class="unbind-btn" @click="newSecret = null">我已保存</button>
      </div>

      <section v-if="apps.length" class="dev-list">
        <h3>已有应用</h3>
        <div v-for="a in apps" :key="a.client_id" class="dev-item">
          <div class="dev-head">
            <strong>{{ a.name }}</strong>
            <span class="dev-cid">{{ a.client_id }}</span>
          </div>
          <p class="dev-sub">回调：{{ a.redirect_uris.join(' , ') }}</p>
          <p class="dev-sub">创建于 {{ a.created_at.slice(0, 10) }} · 状态 {{ a.status }}</p>
          <div class="dev-actions">
            <button class="bind-btn" @click="rotate(a.client_id)">重置密钥</button>
            <button class="unbind-btn" @click="remove(a.client_id)">删除</button>
          </div>
        </div>
      </section>
      <p v-else class="dev-sub">还没有应用。</p>
    </template>
  </div>
</template>

<script setup>
import { onMounted, reactive, ref } from 'vue'
import { currentUser } from '../store'

const API = 'https://api.cslblog.dpdns.org'
const apps = ref([])
const form = reactive({ name: '', redirects: '' })
const formError = ref('')
const creating = ref(false)
const newSecret = ref(null)

const headers = () => ({ 'content-type': 'application/json', Authorization: `Bearer ${currentUser.token}` })

async function load() {
  if (!currentUser.token) return
  const r = await fetch(`${API}/api/oauth/apps`, { headers: headers() })
  if (r.ok) apps.value = (await r.json()).apps || []
}

onMounted(load)

async function createApp() {
  formError.value = ''
  creating.value = true
  try {
    const r = await fetch(`${API}/api/oauth/apps`, {
      method: 'POST', headers: headers(),
      body: JSON.stringify({ name: form.name, redirect_uris: form.redirects })
    })
    const d = await r.json()
    if (!r.ok) { formError.value = d.error || '创建失败'; return }
    newSecret.value = d
    form.name = ''
    form.redirects = ''
    await load()
  } catch {
    formError.value = '网络异常，创建失败'
  } finally {
    creating.value = false
  }
}

async function rotate(clientId) {
  const r = await fetch(`${API}/api/oauth/apps/rotate`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ client_id: clientId })
  })
  const d = await r.json()
  if (r.ok) newSecret.value = d
  else alert(d.error || '重置失败')
}

async function remove(clientId) {
  if (!confirm('删除后该应用将无法再登录，确定？')) return
  const r = await fetch(`${API}/api/oauth/apps?client_id=${encodeURIComponent(clientId)}`, { method: 'DELETE', headers: headers() })
  if (r.ok) await load()
  else alert('删除失败')
}

async function copySecret() {
  const text = `client_id: ${newSecret.value.client_id}\nclient_secret: ${newSecret.value.client_secret}`
  try { await navigator.clipboard.writeText(text); alert('已复制') } catch { alert(text) }
}
</script>

<style scoped>
.dev-sub { color: #9aa4b2; font-size: 13px; }
.dev-warn { margin: 12px 0; }
.dev-form input, .dev-form textarea { display: block; width: 100%; margin: 8px 0; padding: 10px; border-radius: 8px; border: 1px solid #33404f; background: rgba(255,255,255,.04); color: inherit; }
.dev-secret { border: 1px solid #ff9900; border-radius: 10px; padding: 12px; margin: 12px 0; background: rgba(255,153,0,.08); word-break: break-all; }
.dev-secret code { display: block; margin: 6px 0; }
.dev-item { border: 1px solid #33404f; border-radius: 10px; padding: 12px; margin: 10px 0; }
.dev-head { display: flex; gap: 10px; align-items: baseline; }
.dev-cid { font-size: 12px; color: #9aa4b2; }
.dev-actions { display: flex; gap: 10px; margin-top: 8px; }
.dev-error { color: #ff6b6b; }
</style>
