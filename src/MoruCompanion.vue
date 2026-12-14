<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ChevronDown, ChevronUp, Heart, Lightbulb, Sparkles } from '@lucide/vue'
import MoruPortrait, { type MoruMood } from './MoruPortrait.vue'

interface Particle {
  id: number
  symbol: string
  x: number
  y: number
  color: 'rose' | 'violet' | 'amber' | 'sky'
}

const BOND_KEY = 'moru-bond-points'
const DOCK_MIN_KEY = 'moru-dock-minimized'

const props = withDefaults(defineProps<{
  mode?: 'hero' | 'dock'
  listening?: boolean
  thinking?: boolean
  generating?: boolean
  replied?: boolean
  hasError?: boolean
  hasAiReady?: boolean
  userName?: string | null
}>(), {
  mode: 'hero',
})

const emit = defineEmits<{
  prompt: [text: string]
  react: [mood: MoruMood, phrase: string]
}>()

function readStoredNumber(key: string) {
  try {
    const raw = Number(localStorage.getItem(key) ?? '0')
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0
  } catch {
    return 0
  }
}

function readStoredBool(key: string) {
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

const stage = ref<HTMLElement>()
const lookX = ref(0)
const lookY = ref(0)
const lookTilt = ref(0)
const petCount = ref(0)
const bondPoints = ref(readStoredNumber(BOND_KEY))
const minimized = ref(props.mode === 'dock' && readStoredBool(DOCK_MIN_KEY))
const spinning = ref(false)
const squishing = ref(false)
const replaying = ref(false)
const activeMood = ref<MoruMood>('idle')
const speech = ref('')
const speechVisible = ref(false)
const particles = ref<Particle[]>([])

let particleId = 0
let moodTimer: number | undefined
let speechTimer: number | undefined
let idleTimer: number | undefined
let comboTimer: number | undefined
let spinTimer: number | undefined
let thinkTimer: number | undefined
let replayFrame = 0
const particleTimers = new Set<number>()
let cheerIndex = 0
let sparkIndex = 0
let thinkIndex = 0
let pressStart = 0
let suppressNextClick = false
let rubDistance = 0
let lastRubX = 0
let lastRubDir = 0
let lastRubTrigger = 0

const petPhrases = [
  '嘿嘿，好舒服～還想再被摸摸！',
  '軟綿綿的感覺最棒了 ♥',
  '嗚哇～心情瞬間變超好！',
  '被你這樣摸，靈感都冒出來了 ✦',
  '最喜歡跟你一起工作了！愛心大爆發 ♥♥',
]

const squishPhrases = [
  '軟綿綿的吧～像麻糬一樣 ♥',
  '哇～彈回來了！好舒服～',
  '捏捏充電完成，元氣 100% ✦',
]

const rubPhrases = [
  '呼嚕呼嚕…被順毛好幸福 ♥',
  '好溫柔喔～MORU 的能量全滿了！',
  '最喜歡你的摸摸了，今天也會努力幫忙 ✦',
]

const cheerPhrases = [
  '一步一步來就很棒了，我會一直陪著你！',
  '別擔心，難題交給我們一起拆解就好 ✦',
  '你今天已經很努力囉，記得喝口水再繼續！',
  '卡關也沒關係，把想法丟給我，我們一起想辦法！',
  '每完成一小步都超值得誇獎，加油喔 ♥',
]

const thinkingPhrases = [
  '正在幫你動腦整理思緒…',
  '翻找靈感筆記中，馬上就好 ✦',
  '仔細推敲最好的回答中…',
]

const generatingPhrases = [
  '調色盤準備好了，正在為你作畫 ✨',
  '一筆一畫描繪靈感中…',
  '快畫好囉，再等我一下下 🎨',
]

const sparkPrompts = [
  '幫我用三個有趣的角度，發想我們專題可以加入的亮點功能。',
  '幫我把今天的待辦事項整理成輕鬆好執行的 3 個小步驟。',
  '用生動好懂的方式，教我一個今天就能派上用場的新知識。',
  '幫我想一段有溫度又有說服力的簡報開場白。',
]

const bondInfo = computed(() => {
  const pts = bondPoints.value
  if (pts >= 60) return { level: 5, title: '靈魂搭檔' }
  if (pts >= 35) return { level: 4, title: '靈感夥伴' }
  if (pts >= 18) return { level: 3, title: '貼心摯友' }
  if (pts >= 6) return { level: 2, title: '默契好友' }
  return { level: 1, title: '初次見面' }
})

function addBond(amount = 1) {
  bondPoints.value += amount
  try {
    localStorage.setItem(BOND_KEY, String(bondPoints.value))
    window.dispatchEvent(new CustomEvent('moru:bond', { detail: bondPoints.value }))
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

function syncBond(event: Event) {
  const value = (event as CustomEvent<number>).detail
  if (typeof value === 'number' && Number.isFinite(value)) bondPoints.value = value
}

function toggleMinimized() {
  minimized.value = !minimized.value
  try {
    localStorage.setItem(DOCK_MIN_KEY, minimized.value ? '1' : '0')
  } catch {
    // Ignore storage failures.
  }
}

function timeGreeting() {
  const hour = new Date().getHours()
  const who = props.userName ? `${props.userName}，` : ''
  if (hour >= 5 && hour < 12) return `早安${who}！今天想和 MORU 一起完成什麼呢？`
  if (hour >= 12 && hour < 18) return `午安${who}！有什麼靈感或問題都可以問我喔 ✦`
  if (hour >= 18 && hour < 23) return `晚安${who}！辛苦了，讓我陪你把事情順利收尾吧 ♥`
  return `夜深了${who}～我還在陪著你，但也別忘了早點休息喔！`
}

const displayMood = computed<MoruMood>(() => {
  if (props.generating) return 'generating'
  if (props.thinking) return 'thinking'
  if (activeMood.value !== 'idle' && activeMood.value !== 'sleepy') return activeMood.value
  if (props.hasError) return 'error'
  if (props.replied) return 'happy'
  if (props.listening) return 'listening'
  return activeMood.value
})

const moodLabel = computed(() => {
  switch (displayMood.value) {
    case 'generating': return '正在揮灑畫筆中 ✨'
    case 'thinking': return '正在努力思考中…'
    case 'listening': return '正在認真聽你說'
    case 'petted': return petCount.value >= 4 ? '幸福指數爆表 ♥' : '被摸摸好開心'
    case 'happy': return props.replied ? '完成回覆囉 ✦' : '元氣滿滿 ✦'
    case 'waving': return '向你揮揮手'
    case 'sleepy': return '小小打盹中 zZ'
    case 'error': return '遇到一點小狀況'
    default: return props.hasAiReady === false ? '準備就緒（等待連線）' : 'MORU 陪伴中'
  }
})

const dockWhisper = computed(() => {
  if (speechVisible.value && speech.value) return speech.value
  if (props.generating) return generatingPhrases[thinkIndex % generatingPhrases.length]
  if (props.thinking) return thinkingPhrases[thinkIndex % thinkingPhrases.length]
  if (props.hasError) return '哎呀剛剛卡住了，別擔心，我們再試一次看看！'
  if (props.replied) return '寫好囉！看看合不合你的想法 ♥'
  if (props.listening) return '我在認真看你輸入的內容喔～'
  return '點我摸摸頭，或隨時和我繼續聊吧 ✦'
})

function allowsMotion() {
  return typeof window !== 'undefined' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function spawnParticles(symbols: string[], color: Particle['color'], count = 3) {
  if (!allowsMotion()) return
  const spread = props.mode === 'dock' ? 56 : 92
  const created: Particle[] = []
  for (let i = 0; i < count; i++) {
    const id = ++particleId
    created.push({
      id,
      symbol: symbols[i % symbols.length],
      x: Math.round((Math.random() - 0.5) * spread),
      y: Math.round(-10 - Math.random() * 24),
      color,
    })
    const timer = window.setTimeout(() => {
      particleTimers.delete(timer)
      particles.value = particles.value.filter(item => item.id !== id)
    }, 1050)
    particleTimers.add(timer)
  }
  particles.value = [...particles.value.slice(-10), ...created]
}

function showSpeech(text: string, duration = 4200) {
  window.clearTimeout(speechTimer)
  speech.value = text
  speechVisible.value = true
  speechTimer = window.setTimeout(() => {
    speechVisible.value = false
  }, duration)
}

function scheduleSleep() {
  window.clearTimeout(idleTimer)
  if (props.mode === 'dock') return
  idleTimer = window.setTimeout(() => {
    if (props.listening || props.thinking || props.generating) {
      scheduleSleep()
      return
    }
    activeMood.value = 'sleepy'
    showSpeech('呼…有點愛睏，點我一下或輸入訊息就會醒來喔 zZ', 5000)
  }, 45_000)
}

function restartMoodAnimation() {
  window.cancelAnimationFrame(replayFrame)
  replaying.value = true
  replayFrame = window.requestAnimationFrame(() => {
    replaying.value = false
  })
}

function wakeIfSleepy(silent = false) {
  scheduleSleep()
  if (activeMood.value !== 'sleepy') return false
  activeMood.value = 'waving'
  restartMoodAnimation()
  window.clearTimeout(moodTimer)
  moodTimer = window.setTimeout(() => { activeMood.value = 'idle' }, 1400)
  if (!silent) {
    spawnParticles(['✦', '✨'], 'violet', 2)
    showSpeech('啊！我醒著喔～隨時準備好幫忙！', 3200)
    emit('react', 'waving', '啊！我醒著喔～隨時準備好幫忙！')
  }
  return true
}

function setTransientMood(mood: MoruMood, duration: number, phrase: string) {
  window.clearTimeout(moodTimer)
  activeMood.value = mood
  restartMoodAnimation()
  showSpeech(phrase, Math.max(duration + 1200, 3600))
  emit('react', mood, phrase)
  scheduleSleep()
  moodTimer = window.setTimeout(() => {
    activeMood.value = 'idle'
  }, duration)
}

function pet(customPhrase?: string) {
  if (wakeIfSleepy(true)) {
    petCount.value = 1
  } else {
    petCount.value++
  }
  addBond(1)
  window.clearTimeout(comboTimer)
  comboTimer = window.setTimeout(() => { petCount.value = 0 }, 5000)
  const index = Math.min(petCount.value - 1, petPhrases.length - 1)
  const phrase = customPhrase ?? petPhrases[index]
  spawnParticles(petCount.value >= 4 ? ['♥', '✦', '♥', '✨'] : ['♥', '✦'], 'rose', petCount.value >= 4 ? 5 : 3)
  setTransientMood('petted', 1900, phrase)
}

function onAvatarClick(event: MouseEvent) {
  if (suppressNextClick) {
    suppressNextClick = false
    return
  }
  if (event.detail >= 2) return
  pet()
}

function onAvatarPointerDown(event: PointerEvent) {
  if (event.button !== 0) return
  suppressNextClick = false
  pressStart = performance.now()
  squishing.value = true
}

function onAvatarPointerUp() {
  if (!squishing.value) return
  squishing.value = false
  const held = performance.now() - pressStart
  if (held >= 320) {
    suppressNextClick = true
    const phrase = squishPhrases[Math.floor(Math.random() * squishPhrases.length)]
    pet(phrase)
  }
}

function onAvatarPointerCancel() {
  squishing.value = false
  rubDistance = 0
  lastRubDir = 0
}

function onAvatarRub(event: PointerEvent) {
  if (event.pointerType === 'touch' && !squishing.value) return
  const now = performance.now()
  if (lastRubX) {
    const dx = event.clientX - lastRubX
    const dir = Math.sign(dx)
    if (dir !== 0 && Math.abs(dx) < 60) {
      if (lastRubDir && dir !== lastRubDir) rubDistance += Math.abs(dx) * 1.4
      else rubDistance += Math.abs(dx) * 0.5
      lastRubDir = dir
    }
  }
  lastRubX = event.clientX
  if (rubDistance >= 110 && now - lastRubTrigger > 2200) {
    rubDistance = 0
    lastRubTrigger = now
    const phrase = rubPhrases[Math.floor(Math.random() * rubPhrases.length)]
    pet(phrase)
  }
}

function onAvatarPointerLeave() {
  squishing.value = false
  rubDistance = 0
  lastRubX = 0
  lastRubDir = 0
}

function spinHop() {
  squishing.value = false
  if (!allowsMotion()) {
    pet()
    return
  }
  addBond(2)
  spinning.value = false
  window.requestAnimationFrame(() => { spinning.value = true })
  window.clearTimeout(spinTimer)
  spinTimer = window.setTimeout(() => { spinning.value = false }, 750)
  spawnParticles(['✦', '♥', '★', '✨'], 'amber', 5)
  setTransientMood('happy', 2200, '轉個圈圈～今天也要一起閃閃發亮！')
}

function greet() {
  addBond(1)
  const phrase = timeGreeting()
  spawnParticles(['✦', '♪'], 'violet', 3)
  setTransientMood('waving', 1800, phrase)
}

function cheerUp() {
  addBond(1)
  const phrase = cheerPhrases[cheerIndex++ % cheerPhrases.length]
  spawnParticles(['✨', '♥', '✦'], 'amber', 4)
  setTransientMood('happy', 2200, phrase)
}

function giveSpark() {
  addBond(1)
  const prompt = sparkPrompts[sparkIndex++ % sparkPrompts.length]
  spawnParticles(['✦', '✨', '★'], 'sky', 4)
  setTransientMood('happy', 2000, '叮咚！幫你放好一個靈感在輸入框囉，按送出就能開始～')
  emit('prompt', prompt)
}

function onPointerMove(event: PointerEvent) {
  if (!allowsMotion() || !stage.value || minimized.value) return
  const rect = stage.value.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const cx = rect.left + rect.width / 2
  const cy = rect.top + rect.height / 2
  const dx = Math.max(-1, Math.min(1, (event.clientX - cx) / 220))
  const dy = Math.max(-1, Math.min(1, (event.clientY - cy) / 180))
  const scale = props.mode === 'dock' ? 0.55 : 1
  lookX.value = Number((dx * 7 * scale).toFixed(2))
  lookY.value = Number((dy * 5 * scale).toFixed(2))
  lookTilt.value = Number((dx * 6 * scale).toFixed(2))
}

function onPointerReset() {
  lookX.value = 0
  lookY.value = 0
  lookTilt.value = 0
}

function stopThinkingCycle() {
  window.clearInterval(thinkTimer)
  thinkTimer = undefined
}

function startThinkingCycle() {
  stopThinkingCycle()
  thinkIndex = 0
  const list = props.generating ? generatingPhrases : thinkingPhrases
  showSpeech(list[0], 3400)
  thinkTimer = window.setInterval(() => {
    thinkIndex++
    const currentList = props.generating ? generatingPhrases : thinkingPhrases
    showSpeech(currentList[thinkIndex % currentList.length], 3400)
  }, 3200)
}

watch(() => props.listening, listening => {
  if (listening) {
    wakeIfSleepy(true)
    if (props.mode === 'hero' && !speechVisible.value) showSpeech('我在認真聽喔，想聊什麼都可以～', 2600)
  } else {
    scheduleSleep()
  }
})

watch(() => props.thinking || props.generating, active => {
  if (active) {
    wakeIfSleepy(true)
    startThinkingCycle()
  } else {
    stopThinkingCycle()
  }
})

watch(() => props.replied, replied => {
  if (!replied) return
  addBond(1)
  spawnParticles(['✦', '♥', '✨'], 'amber', 4)
  showSpeech('寫好囉！看看合不合你的想法 ♥', 3600)
})

watch(() => props.hasError, hasError => {
  if (!hasError) return
  showSpeech('哎呀剛剛卡住了，別擔心，我們再試一次看看！', 4200)
})

onMounted(() => {
  window.addEventListener('pointermove', onPointerMove, { passive: true })
  document.documentElement.addEventListener('pointerleave', onPointerReset)
  window.addEventListener('blur', onPointerReset)
  window.addEventListener('moru:bond', syncBond)
  if (props.thinking || props.generating) {
    startThinkingCycle()
  } else if (props.hasError) {
    showSpeech('哎呀剛剛卡住了，別擔心，我們再試一次看看！', 4200)
  } else if (props.mode === 'hero') {
    showSpeech(timeGreeting(), 4800)
    scheduleSleep()
  }
})

onUnmounted(() => {
  window.removeEventListener('pointermove', onPointerMove)
  document.documentElement.removeEventListener('pointerleave', onPointerReset)
  window.removeEventListener('blur', onPointerReset)
  window.removeEventListener('moru:bond', syncBond)
  window.clearTimeout(moodTimer)
  window.clearTimeout(speechTimer)
  window.clearTimeout(idleTimer)
  window.clearTimeout(comboTimer)
  window.clearTimeout(spinTimer)
  window.cancelAnimationFrame(replayFrame)
  stopThinkingCycle()
  for (const timer of particleTimers) window.clearTimeout(timer)
  particleTimers.clear()
})
</script>

<template>
  <div v-if="mode === 'dock'" ref="stage" class="moru-dock" :class="{ 'moru-dock-minimized': minimized }" :data-mood="displayMood">
    <button v-if="minimized" type="button" class="moru-dock-chip" aria-label="展開 MORU 互動陪伴" @click="toggleMinimized">
      <MoruPortrait class="moru-dock-chip-avatar" :mood="displayMood === 'idle' ? undefined : displayMood" />
      <span class="moru-status-dot" aria-hidden="true"></span>
      <span>{{ moodLabel }}</span>
      <ChevronDown :size="14" aria-hidden="true" />
    </button>
    <div v-else class="moru-dock-bar">
      <div class="moru-dock-stage">
        <span class="moru-aura moru-dock-aura" aria-hidden="true"></span>
        <span v-if="displayMood === 'thinking' || displayMood === 'generating'" class="moru-orbit" aria-hidden="true">
          <span>✦</span><span>✧</span>
        </span>
        <div class="moru-particles" aria-hidden="true">
          <span
            v-for="particle in particles"
            :key="particle.id"
            class="moru-particle"
            :class="`moru-particle-${particle.color}`"
            :style="{ '--px': `${particle.x}px`, '--py': `${particle.y}px` }"
          >{{ particle.symbol }}</span>
        </div>
        <button
          type="button"
          class="moru-avatar-button moru-dock-avatar-btn"
          :class="{ 'moru-spinning': spinning, 'moru-squishing': squishing }"
          :style="{ '--look-x': `${lookX}px`, '--look-y': `${lookY}px`, '--look-tilt': `${lookTilt}deg` }"
          aria-label="點一下摸摸 MORU，長按捏捏，雙擊轉圈圈"
          title="點一下摸摸 MORU · 長按捏捏 · 雙擊轉圈圈"
          @click="onAvatarClick"
          @dblclick.prevent="spinHop"
          @pointerdown="onAvatarPointerDown"
          @pointerup="onAvatarPointerUp"
          @pointercancel="onAvatarPointerCancel"
          @pointermove="onAvatarRub"
          @pointerleave="onAvatarPointerLeave"
        >
          <MoruPortrait class="moru-dock-portrait" :mood="replaying ? undefined : displayMood" alt="MORU 的手繪角色正面" />
        </button>
      </div>
      <div class="moru-dock-copy" aria-live="polite">
        <div class="moru-dock-meta">
          <strong>MORU</strong>
          <span class="moru-dock-state"><span class="moru-status-dot" aria-hidden="true"></span>{{ moodLabel }}</span>
          <span class="moru-bond-pill" :title="`好感度 ${bondPoints}（${bondInfo.title}）`">Lv.{{ bondInfo.level }} ♥</span>
        </div>
        <p class="moru-dock-whisper">{{ dockWhisper }}</p>
      </div>
      <div class="moru-dock-actions">
        <button type="button" class="icon-button moru-dock-pet-btn" aria-label="摸摸 MORU" title="摸摸頭" @click="pet()">
          <Heart :size="16" aria-hidden="true" />
        </button>
        <button type="button" class="icon-button" aria-label="收合 MORU 陪伴列" title="收合陪伴列" @click="toggleMinimized">
          <ChevronUp :size="16" aria-hidden="true" />
        </button>
      </div>
    </div>
  </div>

  <div v-else ref="stage" class="moru-companion" :data-mood="displayMood">
    <div class="moru-bubble-slot" aria-live="polite">
      <div class="moru-speech-bubble" :class="{ visible: speechVisible && speech }">
        <span>{{ speech }}</span>
      </div>
    </div>

    <div class="moru-stage-wrap">
      <span class="moru-aura" aria-hidden="true"></span>
      <span class="moru-ground-shadow" aria-hidden="true"></span>
      <span v-if="displayMood === 'thinking' || displayMood === 'generating'" class="moru-orbit" aria-hidden="true">
        <span>✦</span><span>✧</span><span>✦</span>
      </span>
      <span v-if="displayMood === 'sleepy'" class="moru-zzz" aria-hidden="true">z Z</span>
      <div class="moru-particles" aria-hidden="true">
        <span
          v-for="particle in particles"
          :key="particle.id"
          class="moru-particle"
          :class="`moru-particle-${particle.color}`"
          :style="{ '--px': `${particle.x}px`, '--py': `${particle.y}px` }"
        >{{ particle.symbol }}</span>
      </div>

      <button
        type="button"
        class="moru-avatar-button"
        :class="{ 'moru-spinning': spinning, 'moru-squishing': squishing }"
        :style="{ '--look-x': `${lookX}px`, '--look-y': `${lookY}px`, '--look-tilt': `${lookTilt}deg` }"
        aria-label="點一下或滑動摸摸 MORU，長按捏捏，雙擊讓 MORU 轉圈圈"
        title="點我摸摸頭 · 滑動順毛 · 長按捏捏 · 雙擊轉圈圈"
        @click="onAvatarClick"
        @dblclick.prevent="spinHop"
        @pointerdown="onAvatarPointerDown"
        @pointerup="onAvatarPointerUp"
        @pointercancel="onAvatarPointerCancel"
        @pointermove="onAvatarRub"
        @pointerleave="onAvatarPointerLeave"
        @mouseenter="wakeIfSleepy()"
      >
        <MoruPortrait class="welcome-moru" :mood="replaying ? undefined : displayMood" alt="MORU 的手繪角色正面" />
      </button>
    </div>

    <div class="moru-status-row">
      <div class="moru-status-pill" aria-live="polite">
        <span class="moru-status-dot" aria-hidden="true"></span>
        <span>{{ moodLabel }}</span>
      </div>
      <span class="moru-bond-pill" :title="`互動好感度 ${bondPoints} · ${bondInfo.title}`">Lv.{{ bondInfo.level }} · {{ bondInfo.title }} ♥</span>
    </div>

    <div class="moru-companion-bar" role="group" aria-label="與 MORU 互動">
      <button type="button" class="moru-pill-btn" @click="pet()">
        <Heart :size="14" aria-hidden="true" />
        摸摸頭
      </button>
      <button type="button" class="moru-pill-btn" @click="greet">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <path d="M8 14s1.5 2 4 2 4-2 4-2" />
          <line x1="9" x2="9.01" y1="9" y2="9" />
          <line x1="15" x2="15.01" y1="9" y2="9" />
        </svg>
        打招呼
      </button>
      <button type="button" class="moru-pill-btn" @click="giveSpark">
        <Lightbulb :size="14" aria-hidden="true" />
        給我靈感
      </button>
      <button type="button" class="moru-pill-btn" @click="cheerUp">
        <Sparkles :size="14" aria-hidden="true" />
        給我打氣
      </button>
    </div>
  </div>
</template>
