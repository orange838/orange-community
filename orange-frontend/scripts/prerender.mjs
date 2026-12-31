/**
 * 构建后 SEO 预渲染脚本（纯 Node 运行，不依赖浏览器，兼容 Cloudflare Pages 构建环境）
 * 在 vite build 之后执行：为各路由生成带独立 title/meta/canonical 的静态 HTML，
 * 公开页注入可直接被抓取的预渲染正文（Vue 客户端挂载后会替换为交互组件，不影响功能）。
 * 任何外部 API 拉取失败均降级处理，不阻断构建。
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const frontendDir = fileURLToPath(new URL('..', import.meta.url))
const outDirInput = process.argv[2] || process.env.PRERENDER_OUT_DIR || 'dist'
const distDir = path.resolve(frontendDir, outDirInput)
const SITE_ORIGIN = 'https://www.cslblog.dpdns.org'
const API_BASE = process.env.VITE_API_URL || process.env.PRERENDER_API_URL || 'https://api.cslblog.dpdns.org'

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

function formatTimeCN(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(d).replace(/\//g, '-')
}

function todayCN() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date())
}

async function loadPosts() {
  try {
    const res = await fetch(`${API_BASE}/api/posts`, { signal: AbortSignal.timeout(15000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    return Array.isArray(data.posts) ? data.posts : []
  } catch (err) {
    console.warn(`[prerender] 拉取帖子失败，使用静态兜底内容继续：${err.message}`)
    return []
  }
}

const NAV_LINKS = [
  ['/', '首页'],
  ['/posts', '帖子广场'],
  ['/tasks', '任务中心'],
  ['/notice', '公告'],
  ['/promo', '推广链接'],
  ['/dev', '开发者'],
  ['https://aeb.cslblog.dpdns.org', 'AI错题本']
]

const ANNOUNCEMENT = {
  title: '【橙子社区】正式上线公告',
  time: '发布时间：2026-09-13',
  content:
    '各位用户：橙子社区现已正式上线，核心功能已经部署完成并可以正常使用。' +
    '目前项目仍在持续开发与完善中，我们会继续优化现有功能，并逐步推出更多内容。' +
    '感谢大家的支持与耐心，我们会努力为大家带来更好的社区体验！'
}

const PROMO_CARDS = [
  { tag: 'K1 公益服', title: 'K1 公益服 · 远程开机与客户端下载', desc: '我自己的服务器站点：看一眼两台服开没开、点一下远程开机；没装客户端就去下载站拿整合包，直接拖进 HMCL / PCL2。', href: 'https://k1mc.pages.dev' },
  { tag: 'DigitalPlat', title: '本网站由 DigitalPlat FreeDomain 提供支持', desc: '来 DigitalPlat 免费领取域名', href: 'https://dashboard.digitalplat.org/signup?ref=AYxV65nOjF' },
  { tag: '土豆公益', title: '邀请你注册土豆公益', desc: '免费开游戏联机服务器', href: 'https://tudouai.cn/r/3n6bl5b' },
  { tag: '麦块云', title: '邀请你注册麦块云：注册即用，免费调用 DeepSeek 等大模型', desc: '所有账号默认为肥鱼会员，无需签到兑换即可调用全部免费模型；同一个账号还有云服务器与算力服务器。', href: 'https://minekuai.cn/r/A6YPDVZG' },
  { tag: 'MOD', title: '纵横铁路 · ZongHeng Railway', desc: '走出出生点，铁路已经在那里了。自动撒站、自动连线、自动架桥钻洞，把整张地图连成能坐车走通的路网。', href: 'https://zhtl.cslblog.dpdns.org' },
  { tag: 'Class Widgets 2', title: 'Class Widgets 2 · 课程表的终极形态', desc: '我自己在用的桌面课程表小组件：实时显示教学进度，浮窗/迷你模式、调休与课程替换都有，还带插件广场和全新课程表编辑器。', href: 'https://cw.rinlit.cn/' }
]

function shell(inner) {
  const nav = NAV_LINKS.map(([href, label]) => `<a href="${esc(href)}" style="margin-right:16px;color:#d97706;text-decoration:none">${esc(label)}</a>`).join('')
  return `<div style="max-width:960px;margin:0 auto;padding:20px 16px;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;line-height:1.7;color:#303133">
    <header style="margin-bottom:20px;border-bottom:1px solid #eee;padding-bottom:12px"><strong style="font-size:18px;margin-right:20px">橙子社区</strong>${nav}</header>
    <main>${inner}</main>
    <footer style="margin-top:28px;color:#909399;font-size:14px">© 橙子社区（Orange Community）· CSL 个人博客与技术社区</footer>
  </div>`
}

function renderHome(posts) {
  const latest = posts.slice(0, 5)
  const postsHtml = latest.length
    ? latest.map((p) => `<li style="margin-bottom:8px"><a href="/posts" style="color:#303133;font-weight:600">${esc(p.title || p.content?.slice(0, 40) || '帖子')}</a> <span style="color:#909399;font-size:13px">${esc(p.username || '')} · ${esc(formatTimeCN(p.created_at))}</span></li>`).join('')
    : '<li><a href="/posts">前往帖子广场查看最新讨论</a></li>'
  return shell(`
    <h1 style="font-size:24px">橙子社区</h1>
    <p>橙子社区是 CSL 的个人博客与技术社区，记录技术分享、个人随笔与日常开发，设有帖子广场、签到任务与开放应用，也提供 K1 我的世界公益服入口。</p>
    <section style="background:#fff;border:1px solid #ebeef5;border-radius:8px;padding:20px;margin:20px 0">
      <h2 style="font-size:19px;margin-top:0">📢 社区公告：${esc(ANNOUNCEMENT.title)}</h2>
      <p style="color:#909399;font-size:14px">${esc(ANNOUNCEMENT.time)}</p>
      <p>${esc(ANNOUNCEMENT.content)}</p>
    </section>
    <section>
      <h2 style="font-size:19px">最新帖子（<a href="/posts" style="color:#d97706">进入帖子广场</a>）</h2>
      <ul style="list-style:none;padding-left:0">${postsHtml}</ul>
    </section>
    <p style="margin-top:20px">相关入口：<a href="https://aeb.cslblog.dpdns.org">AI 错题本</a> · <a href="/dev">开发者与开放应用</a> · <a href="/promo">推广与友情链接</a></p>
  `)
}

function renderPosts(posts) {
  const list = posts.length
    ? posts.slice(0, 30).map((p) => `<article style="background:#fff;border:1px solid #ebeef5;border-radius:8px;padding:18px;margin-bottom:14px">
        <h2 style="font-size:18px;margin:0 0 6px">${esc(p.title || '无标题')}</h2>
        <p style="color:#909399;font-size:13px;margin:0 0 10px">${esc(p.username || '匿名')} · ${esc(formatTimeCN(p.created_at))}</p>
        <p style="white-space:pre-wrap;margin:0;color:#606266">${esc(String(p.content || '').slice(0, 600))}</p>
      </article>`).join('')
    : '<p>社区帖子讨论尽在橙子社区帖子广场，欢迎访问查看。</p>'
  return shell(`<h1 style="font-size:24px">📋 帖子广场</h1><p>橙子社区帖子广场：看看大家在聊什么，登录后也可以发帖。</p>${list}`)
}

function renderNotice() {
  return shell(`<h1 style="font-size:24px">📢 最新公告</h1>
    <section style="background:#fff;border:1px solid #ebeef5;border-radius:8px;padding:24px">
      <h2 style="font-size:19px;margin-top:0">${esc(ANNOUNCEMENT.title)}</h2>
      <p style="color:#909399;font-size:14px">${esc(ANNOUNCEMENT.time)}</p>
      <p>${esc(ANNOUNCEMENT.content)}</p>
    </section>`)
}

function renderPromo() {
  const cards = PROMO_CARDS.map((c) => `<article style="background:#fff;border:1px solid #ebeef5;border-radius:8px;padding:18px;margin-bottom:12px">
      <p style="color:#d97706;font-size:13px;margin:0">${esc(c.tag)}</p>
      <h2 style="font-size:17px;margin:4px 0"><a href="${esc(c.href)}" rel="noopener">${esc(c.title)}</a></h2>
      <p style="margin:0;color:#606266">${esc(c.desc)}</p>
    </article>`).join('')
  return shell(`<h1 style="font-size:24px">推广与友链</h1><p>橙子社区的推广活动、友情链接与开放应用入口。</p>${cards}`)
}

function renderDev() {
  return shell(`<h1 style="font-size:24px">开放应用</h1>
    <p>橙子社区提供的开放应用与 OAuth 接入说明。第三方应用可以使用橙子社区账号登录，基于 OAuth 2.0 授权码流程获取用户公开资料。</p>
    <ul>
      <li>授权页面：<a href="/oauth/authorize">/oauth/authorize</a></li>
      <li>应用接口：/oauth/token、/oauth/userinfo</li>
      <li>已接入示例应用：<a href="https://aeb.cslblog.dpdns.org">AI 错题本</a>（使用橙子社区账号登录）</li>
    </ul>`)
}

const PUBLIC_PAGES = [
  { path: '/', title: '橙子社区 - CSL 个人博客与技术社区', description: '橙子社区是 CSL 的个人博客与技术社区，记录技术分享、个人随笔与日常开发，设有帖子广场、签到任务与开放应用，也提供 K1 我的世界公益服入口。', ogDescription: 'CSL 的个人博客与技术社区：技术分享、个人随笔、帖子广场与开放应用。', render: renderHome },
  { path: '/posts', title: '帖子广场 - 橙子社区', description: '橙子社区帖子广场：看看大家在聊什么，登录后也可以发帖。', ogDescription: '橙子社区帖子广场：看看大家在聊什么，登录后也可以发帖。', render: renderPosts },
  { path: '/notice', title: '社区公告 - 橙子社区', description: '橙子社区的公告、规则与服务变更记录。', ogDescription: '橙子社区的公告、规则与服务变更记录。', render: renderNotice },
  { path: '/promo', title: '推广与友链 - 橙子社区', description: '橙子社区的推广活动、友情链接与开放应用入口。', ogDescription: '橙子社区的推广活动、友情链接与开放应用入口。', render: renderPromo },
  { path: '/dev', title: '开放应用 - 橙子社区', description: '橙子社区提供的开放应用与 OAuth 接入说明。', ogDescription: '橙子社区提供的开放应用与 OAuth 接入说明。', render: renderDev }
]

const NOINDEX_PAGES = [
  { path: '/login', title: '登录 - 橙子社区', description: '登录橙子社区。' },
  { path: '/profile', title: '个人中心 - 橙子社区', description: '橙子社区个人中心。' },
  { path: '/tasks', title: '任务中心 - 橙子社区', description: '橙子社区任务中心。' },
  { path: '/admin', title: '后台管理 - 橙子社区', description: '橙子社区后台管理。' },
  { path: '/oauth-callback', title: '登录回调 - 橙子社区', description: '橙子社区登录回调。' },
  { path: '/oauth/authorize', title: '应用授权 - 橙子社区', description: '橙子社区应用授权。' },
  { path: '/captcha', title: '人机验证 - 橙子社区', description: '橙子社区人机验证。' }
]

function setMetaTag(html, kind, key, value) {
  const tag = kind === 'rel' ? 'link' : 'meta'
  const re = new RegExp(`<${tag}[^>]*${kind}="${key}"[^>]*>`, 'i')
  const newTag = tag === 'link'
    ? `<link rel="${key}" href="${esc(value)}" />`
    : `<meta ${kind}="${key}" content="${esc(value)}" />`
  if (re.test(html)) return html.replace(re, () => newTag)
  return html.replace('</head>', () => `    ${newTag}\n  </head>`)
}

function removeTag(html, re) {
  return html.replace(re, '')
}

function buildPage(template, { title, description, ogDescription, canonical, noindex, appHtml }) {
  let html = template
  html = html.replace(/<title>.*?<\/title>/s, () => `<title>${esc(title)}</title>`)
  html = setMetaTag(html, 'name', 'description', description)
  if (noindex) html = setMetaTag(html, 'name', 'robots', 'noindex,follow')
  else html = removeTag(html, /\s*<meta name="robots"[^>]*>/)
  if (canonical) html = setMetaTag(html, 'rel', 'canonical', canonical)
  else html = removeTag(html, /\s*<link rel="canonical"[^>]*>/)
  html = setMetaTag(html, 'property', 'og:title', title)
  html = setMetaTag(html, 'property', 'og:description', ogDescription || description || '')
  if (canonical) html = setMetaTag(html, 'property', 'og:url', canonical)
  html = setMetaTag(html, 'name', 'twitter:title', title)
  html = setMetaTag(html, 'name', 'twitter:description', ogDescription || description || '')
  html = html.replace('<div id="app"></div>', () => `<div id="app">${appHtml || ''}</div>`)
  return html
}

async function writeRouteFile(routePath, content) {
  const rel = routePath === '/' ? 'index.html' : `${routePath.replace(/^\//, '')}/index.html`
  const full = path.join(distDir, rel)
  await fs.mkdir(path.dirname(full), { recursive: true })
  await fs.writeFile(full, content, 'utf8')
}

async function main() {
  const templatePath = path.join(distDir, 'index.html')
  const template = await fs.readFile(templatePath, 'utf8')
  const posts = await loadPosts()

  for (const p of PUBLIC_PAGES) {
    const canonical = SITE_ORIGIN + (p.path === '/' ? '/' : p.path)
    const html = buildPage(template, {
      title: p.title,
      description: p.description,
      ogDescription: p.ogDescription,
      canonical,
      noindex: false,
      appHtml: p.render(posts)
    })
    await writeRouteFile(p.path, html)
  }

  for (const p of NOINDEX_PAGES) {
    const html = buildPage(template, {
      title: p.title,
      description: p.description,
      ogDescription: p.description,
      canonical: SITE_ORIGIN + p.path,
      noindex: true,
      appHtml: ''
    })
    await writeRouteFile(p.path, html)
  }

  // Cloudflare Pages 对未匹配路径自动返回 404.html 且状态码为 404（noindex 防误索引）
  const notFoundHtml = buildPage(template, {
    title: '页面不存在 - 橙子社区',
    description: '页面不存在，返回首页继续浏览。',
    canonical: '',
    noindex: true,
    appHtml: ''
  })
  await fs.writeFile(path.join(distDir, '404.html'), notFoundHtml, 'utf8')

  // 同步 sitemap.xml 的 lastmod 为构建日期（UTC+8）
  const sitemapPath = path.join(distDir, 'sitemap.xml')
  try {
    let xml = await fs.readFile(sitemapPath, 'utf8')
    xml = xml.replace(/<lastmod>.*?<\/lastmod>/g, `<lastmod>${todayCN()}</lastmod>`)
    await fs.writeFile(sitemapPath, xml, 'utf8')
  } catch (err) {
    console.warn(`[prerender] 更新 sitemap lastmod 跳过：${err.message}`)
  }

  console.log(`[prerender] 完成：${PUBLIC_PAGES.length} 个公开预渲染页 + ${NOINDEX_PAGES.length} 个 noindex 路由页 + 404.html（预渲染帖子数：${posts.length}）`)
}

main().catch((err) => {
  // 模板缺失属于构建本身异常，此时才抛错终止
  console.error('[prerender] 失败：', err)
  process.exit(1)
})
