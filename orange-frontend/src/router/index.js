import { createRouter, createWebHistory } from 'vue-router'
import { currentUser } from '../store'

import Home from '../view/Home.vue'
import Posts from '../view/Posts.vue'
import PlayCaptchaPage from '../view/PlayCaptchaPage.vue'
import LoginPage from '../view/LoginPage.vue'
import Tasks from '../view/Tasks.vue'
import Notice from '../view/Notice.vue'
import Promo from '../view/Promo.vue'
import Profile from '../view/Profile.vue'
import Admin from '../view/Admin.vue'
import OAuthCallback from '../view/OAuthCallback.vue'
import OAuthAuthorize from '../view/OAuthAuthorize.vue'
import DevApps from '../view/DevApps.vue'

const SITE_ORIGIN = 'https://www.cslblog.dpdns.org'
const DEFAULT_DESC = '橙子社区是 CSL 的个人博客与技术社区，记录技术分享、个人随笔与日常开发，设有帖子广场、签到任务与开放应用，也提供 K1 我的世界公益服入口。'

// 兼容旧的 hash 链接（如 /#/posts 或 /#/oauth/authorize?...）：在 router 初始化前转成 history 路径
if (typeof window !== 'undefined' && window.location.hash.startsWith('#/')) {
  const target = window.location.hash.slice(1)
  window.history.replaceState(window.history.state, '', target)
}

const routes = [
  {
    path: '/',
    component: Home,
    meta: { title: '橙子社区 - CSL 个人博客与技术社区', description: DEFAULT_DESC }
  },
  {
    path: '/posts',
    component: Posts,
    meta: { title: '帖子广场 - 橙子社区', description: '橙子社区帖子广场：看看大家在聊什么，登录后也可以发帖。' }
  },
  { path: '/captcha', component: PlayCaptchaPage, meta: { title: '人机验证 - 橙子社区', noindex: true } },
  {
    path: '/login',
    component: LoginPage,
    meta: { title: '登录 - 橙子社区', description: '登录橙子社区。', noindex: true }
  },
  { path: '/tasks', component: Tasks, meta: { title: '任务中心 - 橙子社区', noindex: true } },
  { path: '/checkin', redirect: '/tasks' },
  {
    path: '/notice',
    component: Notice,
    meta: { title: '社区公告 - 橙子社区', description: '橙子社区的公告、规则与服务变更记录。' }
  },
  {
    path: '/promo',
    component: Promo,
    meta: { title: '推广与友链 - 橙子社区', description: '橙子社区的推广活动、友情链接与开放应用入口。' }
  },
  { path: '/profile', component: Profile, meta: { title: '个人中心 - 橙子社区', noindex: true } },
  { path: '/admin', component: Admin, meta: { title: '后台管理 - 橙子社区', noindex: true } },
  { path: '/oauth-callback', component: OAuthCallback, meta: { title: '登录回调 - 橙子社区', noindex: true } },
  { path: '/oauth/authorize', component: OAuthAuthorize, meta: { title: '应用授权 - 橙子社区', noindex: true } },
  {
    path: '/dev',
    component: DevApps,
    meta: { title: '开放应用 - 橙子社区', description: '橙子社区提供的开放应用与 OAuth 接入说明。' }
  },
  { path: '/:pathMatch(.*)*', redirect: '/' }
]

const router = createRouter({
  history: createWebHistory(),
  routes
})

router.beforeEach((to, from, next) => {
  if (to.path === '/admin' && !['admin', 'super_admin'].includes(currentUser.info?.role)) {
    next('/profile')
    return
  }
  next()
})

// 站内路由切换时同步 title / description / canonical / robots / og，避免所有页面共用一个标题
function upsertMeta(selector, createAttrs, content) {
  let el = document.head.querySelector(selector)
  if (!content) {
    if (el) el.remove()
    return
  }
  if (!el) {
    el = document.createElement(selector.startsWith('link') ? 'link' : 'meta')
    for (const [k, v] of Object.entries(createAttrs)) el.setAttribute(k, v)
    document.head.appendChild(el)
  }
  el.setAttribute('content', content)
}

router.afterEach((to) => {
  const title = to.meta.title || '橙子社区 - CSL 个人博客与技术社区'
  const description = to.meta.description || DEFAULT_DESC
  const canonical = SITE_ORIGIN + (to.path === '/' ? '/' : to.path)

  document.title = title
  upsertMeta('meta[name="description"]', { name: 'description' }, description)
  upsertMeta('meta[name="robots"]', { name: 'robots' }, to.meta.noindex ? 'noindex,follow' : '')
  upsertMeta('link[rel="canonical"]', { rel: 'canonical' }, canonical)
  upsertMeta('meta[property="og:title"]', { property: 'og:title' }, title)
  upsertMeta('meta[property="og:description"]', { property: 'og:description' }, description)
  upsertMeta('meta[property="og:url"]', { property: 'og:url' }, canonical)
  upsertMeta('meta[name="twitter:title"]', { name: 'twitter:title' }, title)
  upsertMeta('meta[name="twitter:description"]', { name: 'twitter:description' }, description)
})

export default router
