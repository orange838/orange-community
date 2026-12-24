<template>
  <div class="page-container">
    <h2>🔗 推广链接</h2>
    <p class="promo-intro">
      这里放的是我在用的服务和作品，点进去看看。
    </p>

    <div class="promo-list">
      <a
        v-for="(item, index) in promos"
        :key="item.key"
        ref="cardRefs"
        :data-fly-from="item.flyFrom"
        class="promo-card"
        :class="'promo-' + item.key"
        :href="item.href"
        target="_blank"
        rel="noopener noreferrer"
        :style="{ transitionDelay: index * 70 + 'ms' }"
      >
        <span class="promo-tag">{{ item.tag }}</span>
        <span class="promo-body">
          <span class="promo-title">{{ item.title }}</span>
          <span class="promo-desc">{{ item.desc }}</span>
          <span v-if="item.meta" class="promo-meta">{{ item.meta }}</span>
        </span>
        <span class="promo-arrow" aria-hidden="true">↗</span>
      </a>
    </div>

    <p class="promo-foot">
      链接均为直达官方站点，不带中间跳转。想互换友链的话，
      <a href="https://qm.qq.com/q/J1lkB9JoWc" target="_blank" rel="noopener noreferrer">加 QQ 交流群</a>找我。
    </p>
  </div>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useStyleMode } from '../composables/useStyleMode'

const { styleMode } = useStyleMode()
const cardRefs = ref([])
let footerEl = null

const promos = [
  {
    key: 'k1mc',
    flyFrom: '',
    tag: 'K1 公益服',
    title: 'K1 公益服 · 远程开机与客户端下载',
    desc: '我自己的服务器站点：看一眼两台服开没开、点一下远程开机；没装客户端就去下载站拿整合包，直接拖进 HMCL / PCL2。',
    meta: '主服 Arclight 1.21.1 + NeoForge · 子服 Paper 1.21.1 · 可用社区账号登录',
    href: 'https://k1mc.pages.dev'
  },
  {
    key: 'digitalplat',
    flyFrom: 'digitalplat',
    tag: 'DigitalPlat',
    title: '本网站由 DigitalPlat FreeDomain 提供支持',
    desc: '来 DigitalPlat 免费领取域名',
    href: 'https://dashboard.digitalplat.org/signup?ref=AYxV65nOjF'
  },
  {
    key: 'tudou',
    flyFrom: 'tudou',
    tag: '土豆公益',
    title: '邀请你注册土豆公益',
    desc: '免费开游戏联机服务器',
    href: 'https://tudouai.cn/r/3n6bl5b'
  },
  {
    key: 'minekuai',
    flyFrom: '',
    tag: '麦块云',
    title: '邀请你注册麦块云：注册即用，免费调用 DeepSeek 等大模型',
    desc: '肥鱼会员改为免费：所有账号默认为肥鱼会员，无需签到兑换即可调用全部免费模型；同一个账号还有云服务器与算力服务器。',
    meta: '手机号 + 短信验证码注册 · 通过邀请注册另送 10 鱼币',
    href: 'https://minekuai.cn/r/A6YPDVZG'
  },
  {
    key: 'railway',
    flyFrom: '',
    tag: 'MOD',
    title: '纵横铁路 · ZongHeng Railway',
    desc: '走出出生点，铁路已经在那里了。自动撒站、自动连线、自动架桥钻洞，把整张地图连成能坐车走通的路网。',
    meta: 'Minecraft 1.21.1 · NeoForge 21.1.x · v1.3.0 · GPL-3.0',
    href: 'https://zhtl.cslblog.dpdns.org'
  },
  {
    key: 'classwidgets',
    flyFrom: '',
    tag: 'Class Widgets 2',
    title: 'Class Widgets 2 · 课程表的终极形态',
    desc: '我自己在用的桌面课程表小组件：实时显示教学进度，浮窗/迷你模式、调休与课程替换都有，还带插件广场和全新课程表编辑器。',
    meta: '桌面课程表小组件 · 光效新设计 · 插件广场',
    href: 'https://cw.rinlit.cn/'
  }
]

// 只有新版亚克力模式才做飞入动画；兼容模式直接静态显示
function playFlyIn() {
  if (styleMode.value !== 'glass') return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

  const cards = (cardRefs.value || []).filter(Boolean)
  const animated = []

  cards.forEach((card) => {
    const key = card.dataset.flyFrom
    if (!key) return
    const source = document.querySelector(`[data-promo-badge="${key}"]`)
    if (!source) return

    const from = source.getBoundingClientRect()
    const to = card.getBoundingClientRect()
    if (!to.width || !to.height) return

    const dx = from.left - to.left
    const dy = from.top - to.top
    const sx = from.width / to.width
    const sy = from.height / to.height
    if (!Number.isFinite(dx) || !Number.isFinite(sx) || sx <= 0 || sy <= 0) return

    card.style.transition = 'none'
    card.style.transformOrigin = 'top left'
    card.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`
    card.style.opacity = '0'
    animated.push(card)

    // 源徽章一边被复制走，一边淡出
    source.classList.add('is-flown')
  })

  if (animated.length) {
    footerEl = document.querySelector('.site-footer')
    if (footerEl) footerEl.classList.add('is-flown-away')
  }

  // 两帧之后再放开过渡，确保起始位置先被浏览器记录
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      animated.forEach((card) => {
        card.style.transition = ''
        card.style.transformOrigin = ''
        card.style.transform = ''
        card.style.opacity = '1'
      })
    })
  })
}

function restore() {
  ;(cardRefs.value || []).filter(Boolean).forEach((card) => {
    card.style.transition = ''
    card.style.transformOrigin = ''
    card.style.transform = ''
    card.style.opacity = ''
  })
  document.querySelectorAll('[data-promo-badge].is-flown').forEach((el) => el.classList.remove('is-flown'))
  const footer = footerEl || document.querySelector('.site-footer')
  if (footer) footer.classList.remove('is-flown-away')
  footerEl = null
}

onMounted(async () => {
  await nextTick()
  // 等一帧，让内容区完成布局后再量尺寸
  requestAnimationFrame(playFlyIn)
})

onBeforeUnmount(restore)
</script>

<style scoped>
.promo-intro {
  color: #909399;
  font-size: 14px;
  line-height: 1.7;
  margin: 10px 0 18px;
}

.promo-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-width: 720px;
}

.promo-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px 18px;
  border-radius: 14px;
  border: 1px solid #e4e7ed;
  background: #fff;
  color: #0f172a;
  text-decoration: none;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.06);
  transition: transform 0.62s cubic-bezier(0.22, 0.68, 0.32, 1), opacity 0.5s ease,
    box-shadow 0.25s ease, border-color 0.25s ease;
  will-change: transform;
}

.promo-card:hover {
  border-color: var(--promo-accent, #ff9900);
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.1);
}

.promo-tag {
  flex: none;
  padding: 5px 10px;
  border-radius: 9999px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
  background: #eff6ff;
  color: #1d4ed8;
}

.promo-tudou .promo-tag {
  background: #fde68a;
  color: #92400e;
}

.promo-k1mc {
  --promo-accent: #c98a4b;
}

.promo-k1mc .promo-tag {
  background: #fdeedb;
  color: #9a5f1f;
}

.promo-minekuai {
  --promo-accent: #2563eb;
}

.promo-minekuai .promo-tag {
  background: #dbeafe;
  color: #1d4ed8;
}

.promo-railway {
  --promo-accent: #059669;
}

.promo-railway .promo-tag {
  background: #d1fae5;
  color: #047857;
}

.promo-body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.promo-title {
  font-weight: 600;
  font-size: 14px;
  line-height: 1.4;
}

.promo-desc {
  font-size: 13px;
  color: #475569;
  line-height: 1.5;
}

.promo-meta {
  font-size: 12px;
  color: #94a3b8;
  margin-top: 2px;
}

.promo-arrow {
  margin-left: auto;
  flex: none;
  color: #c0c4cc;
  font-size: 15px;
}

.promo-card:hover .promo-arrow {
  color: var(--promo-accent, #ff9900);
}

.promo-foot {
  margin-top: 18px;
  font-size: 13px;
  color: #a8abb2;
}

.promo-foot a {
  color: #ff9900;
  text-decoration: none;
  font-weight: 500;
  border-bottom: 1px solid rgba(255, 153, 0, 0.35);
  transition: color 0.2s ease, border-color 0.2s ease;
}

.promo-foot a:hover {
  color: #e68a00;
  border-bottom-color: #e68a00;
}

@media (max-width: 640px) {
  .promo-card {
    padding: 13px 14px;
    gap: 10px;
    align-items: flex-start;
  }
  .promo-tag {
    margin-top: 2px;
  }
}

/* 窄屏：标签单独一行，正文占满，箭头固定在右上，避免横向溢出 */
@media (max-width: 560px) {
  .promo-list { max-width: 100%; }
  .promo-card {
    position: relative;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    padding: 14px 40px 14px 14px;
  }
  .promo-title { font-size: 14px; }
  .promo-arrow {
    position: absolute;
    top: 13px;
    right: 14px;
    margin: 0;
  }
}
</style>
