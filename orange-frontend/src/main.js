import { createApp } from 'vue'
import './style.css'
import App from './App.vue'
import router from './router'
// 【新增】引入状态仓库
import { currentUser } from './store'
// 【新增】前端异常/请求失败上报
import { installClientLogging } from './lib/clientLog'

installClientLogging()

const app = createApp(App)

app.use(router)

// 【新增】挂载到全局属性 $user，这样任何组件都能用 this.$user 访问
app.config.globalProperties.$user = currentUser

app.mount('#app')