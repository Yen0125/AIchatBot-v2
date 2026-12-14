<script setup lang="ts">
import { ref } from 'vue'
import { Settings, X } from '@lucide/vue'
import type { TeamFlowLinkState } from '../shared/teamflow'
import { accountApi, ChatError } from './api'
import type { Preferences } from './preferences'

const props = defineProps<{ scope?: string; apiKeysDisabled?: boolean }>()
const preferences = defineModel<Preferences>({ required: true })
const emit = defineEmits<{ apiKeys: []; unlinked: [] }>()
const dialog = ref<HTMLDialogElement>()
const linkState = ref<TeamFlowLinkState>()
const loading = ref(false)
const unlinking = ref(false)
const confirming = ref(false)
const error = ref('')

function errorMessage(cause: unknown) {
  return cause instanceof ChatError ? cause.message : '目前無法處理 TeamFlow 綁定，請稍後再試。'
}

async function loadLink() {
  const scope = props.scope
  if (!scope || loading.value) return
  loading.value = true
  error.value = ''
  try {
    const { status } = await accountApi<{ status: TeamFlowLinkState }>('/api/teams?action=teamflow-link-status', scope)
    if (props.scope === scope) linkState.value = status
  } catch (cause) {
    error.value = errorMessage(cause)
  } finally {
    loading.value = false
  }
}

function open() {
  if (dialog.value?.open) return
  linkState.value = undefined
  error.value = ''
  confirming.value = false
  dialog.value?.showModal()
  void loadLink()
}

async function unlink() {
  const scope = props.scope
  if (!scope || unlinking.value) return
  unlinking.value = true
  confirming.value = false
  error.value = ''
  try {
    const { status } = await accountApi<{ status: TeamFlowLinkState }>('/api/teams?action=teamflow-unlink', scope, { method: 'POST' })
    if (props.scope !== scope) return
    linkState.value = status
    emit('unlinked')
  } catch (cause) {
    error.value = errorMessage(cause)
  } finally {
    unlinking.value = false
  }
}

function openKeys() {
  dialog.value?.close()
  emit('apiKeys')
}

defineExpose({ open })
</script>

<template>
  <dialog ref="dialog" class="dialog general-settings" aria-labelledby="general-settings-title"
    @cancel.prevent="!unlinking && dialog?.close()">
    <div class="dialog-content">
      <div class="dialog-heading">
        <span class="dialog-icon"><Settings :size="21" aria-hidden="true" /></span>
        <button class="icon-button" type="button" aria-label="關閉設定" :disabled="unlinking" @click="dialog?.close()"><X :size="21" /></button>
      </div>
      <h2 id="general-settings-title">設定</h2>
      <section class="general-settings-section" aria-labelledby="preferences-title">
        <h3 id="preferences-title">本機偏好</h3>
        <label class="general-settings-choice">
          <span>登入後的預設工作區</span>
          <select v-model="preferences.startInTeams">
            <option :value="false">個人對話</option>
            <option :value="true">團隊工作區</option>
          </select>
        </label>
        <label class="general-settings-choice">
          <span>預設團隊類別</span>
          <select v-model="preferences.teamSource">
            <option value="local">一般團隊</option>
            <option value="teamflow">TeamFlow 專題</option>
          </select>
        </label>
        <label class="general-settings-checkbox"><input v-model="preferences.collapseSidebar" type="checkbox" /> 登入後預設收合側欄</label>
        <button type="button" class="plain-button" :disabled="unlinking || apiKeysDisabled" @click="openKeys">API Key 設定</button>
      </section>
      <section class="general-settings-section" aria-labelledby="teamflow-settings-title">
        <h3 id="teamflow-settings-title">TeamFlow 帳號</h3>
        <p v-if="!scope">登入 Moru 後即可管理帳號綁定。</p>
        <p v-else-if="loading" role="status">正在查詢綁定狀態…</p>
        <p v-else-if="unlinking" role="status">正在解除綁定…</p>
        <template v-else-if="linkState === 'linked'">
          <p>已綁定 TeamFlow。</p>
          <button v-if="!confirming" type="button" class="plain-button" @click="confirming = true">解除綁定 TeamFlow</button>
          <template v-else>
            <p>解除後須重新授權才能開啟 TeamFlow 專題。既有團隊對話和評分會保留。</p>
            <div class="general-settings-actions">
              <button type="button" class="plain-button" @click="confirming = false">取消</button>
              <button type="button" class="danger-button" @click="unlink">確認解除綁定</button>
            </div>
          </template>
        </template>
        <template v-else-if="linkState === 'revocation_pending'">
          <p role="status">Moru 已解除綁定，TeamFlow 的授權撤銷尚待同步。</p>
          <button type="button" class="plain-button" @click="unlink">重試撤銷授權</button>
        </template>
        <p v-else-if="linkState === 'unlinked'" role="status">尚未綁定 TeamFlow。</p>
        <button v-else-if="error" type="button" class="plain-button" @click="loadLink">重新查詢</button>
        <p v-if="error" class="dialog-error" role="alert">{{ error }}</p>
      </section>
    </div>
  </dialog>
</template>
