<template>
  <div class="dev-page">
    <div class="dev-card">
      <div class="dev-head">
        <h2>🧩 我的授权应用</h2>
        <p class="dev-sub">任何注册用户都能创建应用。应用通过 OAuth 2.0 让第三方站点用你的橙子社区账号登录。</p>
      </div>

      <div v-if="!currentUser.token" class="dev-empty">
        <p>需要先登录橙子社区，才能管理授权应用。</p>
        <button class="btn btn-primary" @click="goLogin">去登录</button>
      </div>

      <template v-else>
        <section class="block">
          <h3>新建应用</h3>
          <div class="field">
            <label>应用名称</label>
            <input v-model="form.name" maxlength="40" placeholder="例如：K1 开机站（1-40 字）" />
          </div>
          <div class="field">
            <label>回调地址</label>
            <textarea v-model="form.redirects" rows="3" placeholder="每行一个，必须以 https:// 开头，最多 5 个"></textarea>
            <p class="field-tip">要求与请求时传入的地址完全一致（含结尾斜杠与路径）。</p>
          </div>
          <div class="field">
            <label>这个应用要读取哪些权限</label>
            <div class="scope-pick">
              <label class="pick">
                <input type="checkbox" checked disabled />
                <span>用户名与用户 ID<em>登录必需，不能取消</em></span>
              </label>
              <label class="pick">
                <input type="checkbox" v-model="form.scopes" value="email" />
                <span>绑定的邮箱<em>用户已绑邮箱时才返回</em></span>
              </label>
              <label class="pick">
                <input type="checkbox" v-model="form.scopes" value="role" />
                <span>本站角色<em>user / admin 身份标记</em></span>
              </label>
            </div>
            <p class="field-tip">授权页只会列出你勾选的这些；用户看到的说明会随勾选变化。</p>
          </div>
          <button class="btn btn-primary" :disabled="creating" @click="createApp">{{ creating ? '创建中…' : '创建应用' }}</button>
          <p v-if="formError" class="err">{{ formError }}</p>
        </section>

        <section v-if="newSecret" class="block secret">
          <h3>请立即保存 client_secret</h3>
          <p class="dev-sub">只显示这一次，关闭后需要重置才能拿到新的。</p>
          <div class="kv">
            <span class="kv-k">client_id</span>
            <code class="kv-v">{{ newSecret.client_id }}</code>
          </div>
          <div class="kv">
            <span class="kv-k">client_secret</span>
            <code class="kv-v">{{ newSecret.client_secret }}</code>
          </div>
          <button class="btn btn-primary" @click="copySecret">复制两个值</button>
          <button class="btn btn-plain" @click="newSecret = null">我已保存</button>
        </section>

        <section class="block">
          <h3>已有应用</h3>
          <div v-for="a in apps" :key="a.client_id" class="item">
            <div class="item-head">
              <strong>{{ a.name }}</strong>
              <span class="cid">{{ a.client_id }}</span>
            </div>
            <div class="kv">
              <span class="kv-k">回调</span>
              <code class="kv-v">{{ a.redirect_uris.join('  ·  ') }}</code>
            </div>
            <p class="dev-sub">创建于 {{ a.created_at.slice(0, 10) }} · 状态 {{ a.status }}</p>
            <p class="dev-sub">权限：{{ scopeText(a.scopes) }}</p>
            <div class="item-actions">
              <button class="btn btn-plain sm" @click="rotate(a.client_id)">重置密钥</button>
              <button class="btn btn-danger sm" @click="remove(a.client_id)">删除</button>
            </div>
          </div>
          <p v-if="!apps.length" class="dev-sub">还没有应用。</p>
        </section>
      </template>
    </div>
  </div>
</template>

<script setup>
import { onMounted, reactive, ref } from 'vue'
import { currentUser } from '../store'
import { useRouter } from 'vue-router'

const API = 'https://api.cslblog.dpdns.org'
const router = useRouter()
const apps = ref([])
const form = reactive({ name: '', redirects: '', scopes: [] })
const formError = ref('')
const creating = ref(false)
const newSecret = ref(null)

const headers = () => ({ 'content-type': 'application/json', Authorization: `Bearer ${currentUser.token}` })

const SCOPE_TEXT = { profile: '用户名', email: '邮箱', role: '角色' }
function scopeText(scopes) {
  const list = Array.isArray(scopes) && scopes.length ? scopes : ['profile']
  return list.map((k) => SCOPE_TEXT[k] || k).join(' · ')
}

function goLogin() {
  router.push(`/login?mode=login&next=${encodeURIComponent('/#/dev')}`)
}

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
      body: JSON.stringify({ name: form.name, redirect_uris: form.redirects, scopes: form.scopes })
    })
    const d = await r.json()
    if (!r.ok) { formError.value = d.error || '创建失败'; return }
    newSecret.value = d
    form.name = ''
    form.redirects = ''
    form.scopes = []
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
.dev-page { min-height: 100%; display: flex; justify-content: center; align-items: flex-start; padding: 8px 4px 24px; }
.dev-card { width: 640px; max-width: 100%; background: #fff; border-radius: 12px; box-shadow: 0 4px 20px rgba(0, 0, 0, .08); padding: 26px 28px 22px; }
.dev-head { padding-bottom: 14px; border-bottom: 1px solid #f0f2f5; }
.dev-head h2 { margin: 0 0 6px; font-size: 19px; color: #303133; }
.dev-sub { margin: 6px 0 0; font-size: 13px; color: #909399; line-height: 1.65; }

.block { margin-top: 20px; }
.block h3 { margin: 0 0 12px; font-size: 15px; color: #303133; }
.field { margin-bottom: 12px; }
.field label { display: block; margin-bottom: 6px; font-size: 13px; color: #606266; }
.field input, .field textarea { width: 100%; padding: 10px 12px; border: 1px solid #dcdfe6; border-radius: 6px; outline: none; font-size: 14px; color: #303133; box-sizing: border-box; font-family: inherit; }
.field input:focus, .field textarea:focus { border-color: #ff9900; }
.field-tip { margin: 6px 0 0; font-size: 12px; color: #a8abb2; }

.scope-pick { display: flex; flex-direction: column; gap: 8px; }
.pick { display: flex; align-items: flex-start; gap: 9px; padding: 9px 11px; border: 1px solid #eef0f4; border-radius: 8px; background: #fafbfc; cursor: pointer; }
.pick input { margin: 3px 0 0; flex: none; accent-color: #ff9900; }
.pick span { display: flex; flex-direction: column; gap: 2px; font-size: 13.5px; color: #303133; }
.pick em { font-style: normal; font-size: 12px; color: #a8abb2; }
.pick input:disabled { cursor: default; }

.kv { display: flex; align-items: baseline; gap: 10px; padding: 8px 10px; margin-bottom: 8px; background: #fafbfc; border: 1px solid #f0f2f5; border-radius: 8px; }
.kv-k { flex: 0 0 auto; font-size: 12px; color: #909399; }
.kv-v { font-size: 12px; color: #4b5563; word-break: break-all; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }

.item { padding: 12px 14px; margin-bottom: 10px; border: 1px solid #eef0f4; border-radius: 10px; }
.item-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 10px; margin-bottom: 8px; }
.item-head strong { font-size: 15px; color: #303133; }
.cid { font-size: 12px; color: #a8abb2; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.item-actions { display: flex; gap: 10px; margin-top: 10px; }

.dev-empty { padding: 20px 4px; font-size: 14px; color: #606266; }
.dev-empty p { margin: 0 0 12px; }

.btn { display: inline-flex; align-items: center; justify-content: center; padding: 11px 18px; border-radius: 6px; font-size: 14px; cursor: pointer; transition: all .2s; margin-right: 10px; border: 1px solid transparent; }
.btn-primary { background: #ff9900; border-color: #ff9900; color: #fff; }
.btn-primary:hover:not(:disabled) { background: #e68a00; }
.btn-primary:disabled { background: #f2f3f5; color: #a8abb2; border-color: #f2f3f5; cursor: not-allowed; }
.btn-plain { background: #fff; border-color: #dcdfe6; color: #606266; }
.btn-plain:hover { border-color: #ff9900; color: #ff9900; }
.btn-danger { background: #fff; border-color: #fbc4c4; color: #f56c6c; }
.btn-danger:hover { background: #fef0f0; }
.btn.sm { padding: 7px 14px; font-size: 13px; }

.secret { border: 1px solid #ffd591; background: #fffaf0; border-radius: 10px; padding: 16px; }
.err { margin: 10px 0 0; font-size: 13px; color: #f56c6c; }
</style>
