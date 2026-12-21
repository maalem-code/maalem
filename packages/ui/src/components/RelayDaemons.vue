<script setup lang="ts">
import { LogOut } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useMaalem } from "@/stores/maalem";

/** The list of the signed-in person's daemons on the hosted service. It wears the same colours as the service's sign-in page (relay/pages.ts). */
const store = useMaalem();
const { t } = useI18n();
</script>

<template>
  <div class="brand-page">
    <div class="brand-wrap">
      <a class="brand" href="/" aria-label="Maalem">
        <svg class="logo" viewBox="0 0 140 140" aria-hidden="true"><rect width="140" height="140" rx="30" fill="#043A46" /><path d="M70 30 L44 112 M70 30 L96 112" fill="none" stroke="#94C3CE" stroke-width="9" stroke-linecap="round" /><path d="M54 88 H86" fill="none" stroke="#448D9D" stroke-width="5" stroke-linecap="round" /><circle cx="70" cy="30" r="11" fill="#D4EAE3" /></svg>
        <b>Maalem</b>
      </a>
      <main class="card">
        <header class="head">
          <div>
            <h1>{{ t("relay.title") }}</h1>
            <p v-if="store.relay" class="muted">{{ t("relay.signedInAs", { login: store.relay.user.login }) }}</p>
          </div>
          <button type="button" class="ghost" @click="store.logout()"><LogOut class="size-4" />{{ t("relay.signOut") }}</button>
        </header>
        <p class="muted">{{ t("relay.intro") }}</p>
        <p v-if="store.relay && !store.relay.daemons.length" class="empty">{{ t("relay.none") }}</p>
        <ul class="daemons">
          <li v-for="d in store.relay?.daemons" :key="d.id" class="daemon">
            <div class="row">
              <span class="dot" :class="{ on: d.online }" />
              <span class="name">{{ d.name }}</span>
              <span class="muted small">{{ d.online ? t("relay.online") : t("relay.offline") }} · {{ t("relay.workspaces", d.workspaces.length) }}</span>
              <button type="button" class="btn" :disabled="!d.online" @click="store.chooseDaemon(d.id)">{{ t("relay.open") }}</button>
            </div>
            <ul v-if="d.workspaces.length" class="chips">
              <li v-for="w in d.workspaces.slice(0, 12)" :key="w.id">
                <button type="button" class="chip" :disabled="!d.online" :title="t('relay.openWorkspace', { name: w.name })" @click="store.chooseDaemon(d.id, w.id)">{{ w.name }}</button>
              </li>
            </ul>
          </li>
        </ul>
      </main>
    </div>
  </div>
</template>

<style scoped>
.brand-page {
  --bg: #043a46; --bg2: #06303a; --card: #0b4a58; --line: #1b6475; --text: #d4eae3; --muted: #94c3ce; --accent: #448d9d; --btn: #d4eae3; --btn-text: #043a46; --soft: #0f5666;
  min-height: 100%; display: flex; justify-content: center; overflow: auto; padding: 2rem 1.25rem;
  color: var(--text); background: radial-gradient(120% 90% at 50% 0, var(--bg2), var(--bg));
}
@media (prefers-color-scheme: light) {
  .brand-page { --bg: #eef6f4; --bg2: #ddebe8; --card: #fff; --line: #c4dad7; --text: #043a46; --muted: #3f6f7b; --accent: #2f7384; --btn: #043a46; --btn-text: #d4eae3; --soft: #e8f2ef; }
}
.brand-wrap { width: 100%; max-width: 34rem; margin: auto 0; display: flex; flex-direction: column; align-items: center; }
.brand { display: flex; align-items: center; gap: 0.75rem; margin-bottom: 1.5rem; color: var(--text); text-decoration: none; }
.brand b { font-size: 1.6rem; letter-spacing: 0.02em; }
.logo { width: 3rem; height: 3rem; border-radius: 0.8rem; box-shadow: 0 0 0 1px var(--line), 0 0.4rem 1.2rem rgba(0, 0, 0, 0.25); }
.card { width: 100%; padding: 1.5rem; border: 1px solid var(--line); border-radius: 1rem; background: var(--card); box-shadow: 0 1rem 2.5rem rgba(0, 0, 0, 0.18); display: flex; flex-direction: column; gap: 0.9rem; }
.head { display: flex; align-items: flex-start; justify-content: space-between; gap: 0.75rem; }
h1 { margin: 0; font-size: 1.3rem; line-height: 1.3; }
p { margin: 0; }
.muted { color: var(--muted); }
.small { font-size: 0.78rem; }
.empty { padding: 1rem; border: 1px dashed var(--line); border-radius: 0.7rem; color: var(--muted); font-size: 0.9rem; }
.daemons { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.6rem; }
.daemon { padding: 0.8rem; border: 1px solid var(--line); border-radius: 0.8rem; background: var(--soft); }
.row { display: flex; align-items: center; gap: 0.6rem; }
.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.dot { width: 0.55rem; height: 0.55rem; border-radius: 999px; background: var(--muted); opacity: 0.45; flex: none; }
.dot.on { background: #4ade80; opacity: 1; }
.btn { min-height: 2.1rem; padding: 0.35rem 0.9rem; border: 0; border-radius: 0.55rem; background: var(--btn); color: var(--btn-text); font: inherit; font-weight: 600; cursor: pointer; }
.btn:hover:not(:disabled) { filter: brightness(1.07); }
.btn:disabled, .chip:disabled { opacity: 0.45; cursor: default; }
.ghost { display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.35rem 0.6rem; border: 0; border-radius: 0.5rem; background: transparent; color: var(--muted); font: inherit; font-size: 0.85rem; cursor: pointer; }
.ghost:hover { color: var(--text); background: var(--soft); }
.chips { list-style: none; margin: 0.7rem 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 0.4rem; }
.chip { padding: 0.25rem 0.65rem; border: 1px solid var(--line); border-radius: 0.5rem; background: transparent; color: var(--text); font: inherit; font-size: 0.82rem; cursor: pointer; }
.chip:hover:not(:disabled) { border-color: var(--accent); background: var(--card); }
.btn:focus-visible, .chip:focus-visible, .ghost:focus-visible, .brand:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
</style>
