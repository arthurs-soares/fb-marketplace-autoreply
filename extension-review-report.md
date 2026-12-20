# Chrome Web Store Pre-Submission Review Report

- **Extension:** Marketplace AutoReply AI (`v0.1.0`)
- **Manifest Version:** MV3 (`minimum_chrome_version: 116`)
- **Review Date:** 2026-12-19
- **Reference:** Chrome Web Store Program Policies (`extension-review` 15-point scan)

---

## Summary

| Severity | Count |
| :--- | :---: |
| CRITICAL | 0 |
| HIGH | 0 (1 pendência operacional externa antes do upload: hospedar URL pública do `PRIVACY.md`) |
| MEDIUM | 1 (assets promocionais extras recomendados na CWS: Small Promo Tile `440x280` + screenshots adicionais) |
| PASS | 14 / 15 |

**Verdict:** `LIKELY APPROVED` *(assim que a URL pública HTTPS do `PRIVACY.md` for informada no Developer Dashboard)*

---

## Checks Overview (All 15 CWS Violation Codes)

| # | Check | Violation Code | Status | Notes |
| :-: | :--- | :--- | :---: | :--- |
| 1 | Remote code execution | Blue Argon | PASS | Zero `eval()`, `new Function()`, CDN scripts ou `importScripts`. `pdf.worker` empacotado localmente via Vite `?url`. `world: 'MAIN'` usa apenas funções locais empacotadas. |
| 2 | Code obfuscation | Red Titanium | PASS | `btoa`/`String.fromCharCode` usados exclusivamente em `src/core/auth/openrouterPkce.ts` (RFC 7636 S256). |
| 3 | Excessive / unused permissions | Purple Potassium | PASS | Todas as 7 `permissions` são usadas; `facebook.com/*` estreitado para `/marketplace/*` e `/messages/*`; Discord movido para `optional_host_permissions`. Justificativas prontas em `store/CWS_SUBMISSION.md`. |
| 4 | Privacy policy | Purple Lithium | ACTION BEFORE SUBMIT | `PRIVACY.md` atualizado cobrindo Inbox, Listing Sync, PDF local, Style Learning, Chat IA Coach e Discord opcional. **Ação necessária no upload:** publicar `PRIVACY.md` em URL HTTPS pública no CWS Dashboard. |
| 5 | Metadata & assets | Yellow Zinc | MEDIUM | `name` (24/45), `description` (131/132), ícones `16/24/32/48/128`px e 1 screenshot `1280x800` presentes. Recomendado adicionar Small Promo Tile (`440x280`) e 2–4 screenshots extras. |
| 6 | Single purpose | Red Magnesium | PASS | Todos os módulos servem exclusivamente ao atendimento assistido/automatizado de vendas no Facebook Marketplace. |
| 7 | Deceptive behavior | Red Nickel | PASS | Funcionalidades alinhadas ao título, descrição e guia `store/CWS_SUBMISSION.md`. |
| 8 | Insecure data transmission | Purple Copper | PASS | 100% HTTPS; chaves API enviadas em headers (`Authorization`, `x-goog-api-key`), nunca em query string. |
| 9 | Keyword stuffing | Yellow Argon | PASS | Título e descrição claros, sem repetição artificial de palavras-chave. |
| 10 | Minimum functionality | Yellow Potassium | PASS | Extensão completa com Popup, Side Panel, Options, Service Worker e Content Script. |
| 11 | Undisclosed affiliate links | Grey Titanium | PASS | Nenhuma ocorrência. |
| 12 | Cryptocurrency mining | Grey Silicon | PASS | Nenhuma ocorrência. |
| 13 | Copyright circumvention | Blue Zinc | PASS | Nenhuma ocorrência. |
| 14 | Notification spam | Yellow Nickel | PASS | Notificações apenas em revisão humana e erros críticos com deduplicação + cooldown de 5 min (`src/background/notifications.ts`). |
| 15 | Data collection without consent | Purple Nickel | PASS | Automação inicia desativada em Modo Rascunho (`enabled: false`, `mode: 'draft_only'`); importação de anúncios e Webhook Discord exigem ação explícita do usuário. |

---

## Remaining Manual Item Before Store Upload

### Issue: Public HTTPS Privacy Policy URL
- **Severity:** HIGH (blocking at CWS Dashboard submission form)
- **Violation Code:** Purple Lithium
- **Root Cause:** `PRIVACY.md` está completo no repositório, mas a CWS exige uma URL pública acessível via `https://` preenchida no campo *Privacy Policy URL* do Developer Dashboard.
- **File(s):** `PRIVACY.md`, `store/CWS_SUBMISSION.md`
- **Solution:** Publicar `PRIVACY.md` (ex.: GitHub Pages ou link público do repositório) e colar a URL no Developer Dashboard ao enviar `dist.zip`.
