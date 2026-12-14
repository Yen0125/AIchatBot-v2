# MORU AI 聊天工作空間

以 Vue 3、TypeScript 和 Vite 打造的互動 AI 聊天網站。後端支援設定伺服器共用金鑰（`GEMINI_API_KEY` 或 `OPENAI_API_KEY`），設定後所有使用者免輸入 API Key 即可直接對話；同時也保留個人金鑰覆蓋設定與模型切換。前端呼叫同源的 `/api/chat`，Vercel Function 轉送訊息給所選模型的提供者，再將完成的對話寫入 Turso。

| API 提供者 | 伺服器共用環境變數 | 個人金鑰來源 |
| --- | --- | --- |
| Google Gemini | `GEMINI_API_KEY`（或 `GOOGLE_API_KEY`） | [Google AI Studio](https://aistudio.google.com/apikey) |
| OpenAI | `OPENAI_API_KEY` | [OpenAI API Keys](https://platform.openai.com/api-keys) |

開啟網站或更新金鑰時，`/api/models` 會使用該金鑰從提供者讀取目前的文字聊天模型。個人聊天和團隊 AI 對話共用這份清單，也可按模型選單旁的重新整理按鈕更新。模型的實際使用仍取決於 API 專案權限和額度。

## 圖片功能

個人和團隊 AI 對話都能每次附上一張 PNG、JPEG 或 WebP。可以選檔、把圖片拖進聊天區，或在輸入框按 Ctrl+V（Mac 為 Command+V）貼上。手機的大圖會在瀏覽器縮小，送出前可先預覽。對話中的縮圖可在原頁放大。要生成圖片，點輸入欄旁的「生成圖片」，選擇圖片模型後輸入描述，也可附上參考圖。圖片生成須有對應 API 專案的圖片權限與額度。Nano Banana 2（Gemini 3.1 Flash Image）不提供免費 API 額度。聊天紀錄會保存已送出的圖片，團隊 AI 對話裡的圖片可由該團隊成員查看。

## TeamFlow 服務串接

TeamFlow 後端直接向 Gemini 取得對話評分。Moru 提供服務狀態驗證，也可以向 TeamFlow 查詢授權專題的脈絡。

| 方向 | 請求 | Bearer 密鑰 |
| --- | --- | --- |
| TeamFlow → Moru | `GET /api/teamflow/status` | `TEAMFLOW_MORU_SECRET` |
| Moru → TeamFlow | `POST /api/moru/project-context` | `MORU_TEAMFLOW_SECRET` |

- 狀態端點以 `200` 回傳 `{"status":"ok"}`，並加上 `Cache-Control: no-store`。驗證失敗回 `401`，錯誤方法回 `405`。端點不查資料庫或呼叫模型。
- Moru 的 `TEAMFLOW_BASE_URL` 填入 TeamFlow 後端的基底網址。正式環境使用 HTTPS，本機可使用 `http://localhost:5173`。Moru 查詢專題時使用 JSON，只傳 `projectId`、`memberId`、`taskId`。未指定任務時傳 `null`。查詢最多等待 5 秒，不跟隨重新導向。
- 兩把密鑰各使用不同的 64 位小寫十六進位字元，並在兩站後端設定同名同值。可執行兩次 `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` 產生。
- 本機設定 Moru 的 `.env.local` 後重啟 Vite。可用 `npm run dev -- --port 5175` 啟動 Moru，將 Moru 的 `APP_URL` 與 TeamFlow 的 `MORU_BASE_URL` 設為 `http://localhost:5175`。正式環境在兩站各自設定環境變數後重新部署。

### 帳號綁定與專題團隊對話

登入 Moru，開啟團隊工作區並點「連結 TeamFlow」。TeamFlow 會要求登入並確認授權。返回 Moru 後，點選「TeamFlow 專題」中的項目即可開啟各專題共用的 Moru 團隊對話。TeamFlow 成員資格決定存取權，從專題移除後，Moru 會拒絕後續讀取及傳送。

右上角「設定」可調整此瀏覽器的預設工作區、團隊類別和側欄，或在「TeamFlow 帳號」解除綁定。Moru 會先停止帳號在本機的專題存取，再請 TeamFlow 撤銷授權。如果遠端同步失敗，可在設定中重試。團隊對話及評分紀錄會保留。

**回跳設定**　在 Moru 後端設定完整來源網址 `APP_URL`，例如 `https://ai-chatbot-ebon-one-85.vercel.app`。在 TeamFlow 後端設定完全相符的 `MORU_LINK_REDIRECT_URI=https://ai-chatbot-ebon-one-85.vercel.app/api/teamflow/callback`。正式使用 HTTPS。本機範例為 `http://localhost:5175/api/teamflow/callback`。兩站的 `MORU_TEAMFLOW_SECRET` 使用同名同值，僅在後端保存。

| 階段 | 路徑 | 參數 |
| --- | --- | --- |
| 開始連結 | Moru `POST /api/teams?action=teamflow-link` | Moru 登入工作階段 |
| 授權入口 | TeamFlow `GET /moru/connect` | `redirect_uri`、`state`、PKCE S256 `code_challenge` |
| 確認授權 | TeamFlow `POST /api/moru/link/authorize` | TeamFlow 登入工作階段、`redirectUri`、`state`、`codeChallenge`、`approve` |
| 授權回跳 | Moru `GET /api/teamflow/callback` | `code` 與原本的 `state`。取消時回 `error=access_denied` 與 `state` |
| 交換授權碼 | TeamFlow `POST /api/moru/link/exchange` | `code`、`codeVerifier`、`redirectUri` 和 Moru 登入工作階段的 `moruEmail` |
| 查詢專題 | TeamFlow `POST /api/moru/projects` | `memberId` |
| 驗證單一專題 | TeamFlow `POST /api/moru/project-context` | `projectId`、`memberId`、`taskId: null` |

綁定需要 Moru 登入提供者已驗證的 Email，且必須與 TeamFlow 帳號的 Email 相同。TeamFlow 比對時忽略大小寫和前後空白。Email 不同時請切換成相同 Email 的帳號，並重新開始綁定。

Moru 在相同登入工作階段比對 `state`，以 PKCE verifier 及 `Authorization: Bearer <MORU_TEAMFLOW_SECRET>` 換碼。授權碼由 TeamFlow 發行，有效期 5 分鐘，且只能兌換一次。Moru 在後端保存穩定的 `memberId`，一個 TeamFlow 帳號對應一個 Moru 帳號。

TeamFlow 回應範例

- 換碼成功為 `200 {"memberId":"user-123"}`。授權碼過期、已使用或驗證碼有誤為 `400 {"error":"授權碼無效、已使用或已過期。","code":"invalid_grant"}`。
- 專題查詢成功為 `200 {"projects":[{"id":"proj-123","name":"校園活動網站","status":"active","isLeader":false}]}`。沒有目前可查閱的專題時為 `200 {"projects":[]}`。帳號尚未授權為 `403 {"error":"此 TeamFlow 帳號尚未授權 Moru。","code":"account_not_linked"}`。
- 專題驗證成功為 `200 {"memberId":"user-123","project":{"id":"proj-123","name":"校園活動網站","description":""},"task":null}`。已移除成員或專題不存在時為 `403 {"error":"你已無權存取此專題，或專題不存在。","code":"project_access_denied"}`。

Moru 前端以 `GET /api/teams?action=teamflow-projects` 顯示清單，以 `POST /api/teams?action=teamflow-open` 傳送 `{"projectId":"proj-123"}` 並取得 `{"teamId":"…"}`。回傳的 ID 可沿用既有團隊對話路徑。資格撤銷時，Moru 回傳 `403` 與 `TEAMFLOW_ACCESS_DENIED`。

TeamFlow 專題對話提供「送到 TeamFlow 評分」。按下按鈕會從目前頻道讀取登入者的文字發言。AI 頻道會連同 Moru 對這些發言的回答送出。結果寫入對應的 TeamFlow 專題評分紀錄，同一份內容重送會沿用原提交。Moru 使用既有 `MORU_TEAMFLOW_SECRET` 呼叫 TeamFlow 的 `POST /api/moru/conversation-grades`。

本機可用 `node --test test/teamflow-link.test.mjs` 驗證綁定、共用對話和權限撤銷。

## 本機開發

使用 Node.js 24 LTS。

```sh
npm ci
npm run dev
```

開啟終端顯示的本機網址，點選「API Key 設定」，選擇提供者並輸入對應金鑰。預設使用 `.local/chat.db` 儲存本機對話。要在本機連接 Turso，將 `.env.example` 複製為 `.env.local`，填入資料庫網址和權杖後重啟開發伺服器。

`npm run build` 會執行 TypeScript 型別檢查並產出 `dist/`。

使用 `npm run dev` 並透過 `localhost` 或 `127.0.0.1` 開啟網站時，若使用本機 SQLite，左側欄會顯示「本機測試登入」。選擇測試帳號 A 或 B，即可測試登入後的對話與團隊功能。要同時測試兩位使用者，可用一般視窗和無痕視窗各登入一個帳號。測試帳號沿用登入後的功能，資料儲存在 `.local/chat.db`。

## 部署到 Vercel

1. 在 Turso 建立一個 libSQL 資料庫。從 Turso 控制台取得資料庫網址和可讀寫的資料庫權杖。也可用 Turso CLI 取得既有資料庫的憑證。 [Turso TypeScript 文件](https://docs.turso.tech/sdk/ts/quickstart#remote-libsql-database-libsql-client)

   ```sh
   turso db show --url lumina
   turso db tokens create lumina
   ```

2. 將專案來源推送到 Git 儲存庫，由 Vercel 匯入。框架選擇 Vite，使用專案根目錄的 `vercel.json`。 [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite)
3. 在 Vercel 專案的 **Settings → Environment Variables** 為 Production 設定以下變數，然後部署。設定 `GEMINI_API_KEY` 或 `OPENAI_API_KEY` 後，所有使用者開啟網站即可免填 API Key 直接對話。預覽部署若也需要對話儲存，可加入對應 Preview 環境的憑證。 [Vercel 環境變數文件](https://vercel.com/docs/environment-variables)

   | 變數 | 值 |
   | --- | --- |
   | `TURSO_DATABASE_URL` | Turso 提供的 `libsql://…turso.io` 或 `https://…turso.io` 網址 |
   | `TURSO_AUTH_TOKEN` | 具備該資料庫讀寫權限的權杖 |
   | `GEMINI_API_KEY` | （選填，推薦）伺服器共用的 Google Gemini API Key，設定後免填金鑰即可對話（亦支援 `GOOGLE_API_KEY` / `GOOGLE_GENERATIVE_AI_API_KEY`） |
   | `OPENAI_API_KEY` | （選填）伺服器共用的 OpenAI API Key，設定後免填金鑰即可對話 |

4. 開啟部署網址，若已設定伺服器共用金鑰，上方狀態會顯示「內建 AI 已就緒」，可直接送出訊息（也仍可在設定中輸入個人金鑰覆蓋）。重新整理後，從側欄開啟剛才的對話，確認訊息已寫入 Turso。資料表會在首次使用時自動建立。

## 啟用 Google 登入

1. 在 Google Cloud 的 **Google Auth Platform** 設定應用程式名稱和使用者對象，然後到 **Clients** 建立類型為 **Web application** 的 OAuth 用戶端。 [Google OAuth 用戶端設定](https://developers.google.com/workspace/guides/create-credentials#oauth-client-id)
2. 在用戶端的 **Authorized redirect URIs** 加入正式回呼網址，例如 `https://你的網域.vercel.app/api/auth/callback`。網址必須與程式送出的回呼網址完全一致。 [Google OpenID Connect 文件](https://developers.google.com/identity/openid-connect/openid-connect)
3. 在 Vercel 專案的 **Settings → Environment Variables** 為 **Production** 加入下列變數。完成後重新部署，再用你設定的正式網址開站。 [Vercel 環境變數文件](https://vercel.com/docs/environment-variables)

   | 變數 | 值 |
   | --- | --- |
   | `APP_URL` | 正式網站的網址，例如 `https://你的網域.vercel.app`（在 Vercel 上若未填會自動比對部署網址，本機自動比對 `localhost`） |
   | `GOOGLE_CLIENT_ID` | Google 的 OAuth Client ID（亦相容 `GOOGLE_OAUTH_CLIENT_ID`） |
   | `GOOGLE_CLIENT_SECRET` | 同一個 OAuth 用戶端的 Client Secret，僅供後端使用（亦相容 `GOOGLE_OAUTH_CLIENT_SECRET`） |

4. 點右上角或側欄的「使用 Google 登入」，登入後發一則訊息。登出並登入另一個帳號，應只看到該帳號的紀錄。相同帳號在另一台裝置登入後，可以開啟原本的對話。

本機測試可建立獨立的 OAuth 用戶端，將 `http://localhost:5173/api/auth/callback` 加入允許的回呼網址，並在 `.env.local` 填入上表的兩個 Google 憑證（`APP_URL` 可填 `http://localhost:5173` 或省略以自動對應本機網址與連接埠）。若使用 SQLite，本機環境可省略兩個 Turso 變數。

## 啟用 ChatGPT 帳號登入

1. 向 OpenAI 申請網站的 **Sign in with ChatGPT** OAuth 用戶端。正式回呼網址使用 `https://ai-chatbot-ebon-one-85.vercel.app/api/auth/openai-callback`，須由 OpenAI 登記到該用戶端。 [申請用戶端](https://developers.openai.com/siwc/request-client-id)
2. 核准後，在 Vercel 的 Production 設定 `OPENAI_CLIENT_ID`。如果 OpenAI 核發的是採用 `client_secret_basic` 的用戶端，也設定 `OPENAI_CLIENT_SECRET`。沿用與回呼網址同網域的 `APP_URL`，再重新部署。 [網站整合文件](https://developers.openai.com/siwc/website)
3. 側欄會顯示「使用 ChatGPT 登入」。同一個 ChatGPT 身分可以在不同裝置查看其對話，Google 帳號與訪客紀錄各自獨立，即使兩個登入帳號的電子郵件相同。

目前 ChatGPT 登入只用於確認使用者身分，聊天需輸入自己的 OpenAI 或 Gemini API Key。若要讓遠端託管的網站沿用使用者的 ChatGPT 方案額度，需取得 OpenAI 的方案用量授權。 [ChatGPT 方案用量文件](https://developers.openai.com/siwc/token-sharing-open-source)

## 金鑰和對話紀錄

- 登入後可將 OpenAI 和 Gemini 的 API Key 分別加密儲存到帳號，換裝置登入也能使用。金鑰可在設定中更新或清除，儲存後只回傳已設定的提供者。Vercel 的 Turso 憑證和金鑰加密金鑰只供後端使用。
- 訪客的 API Key 只保留在目前頁面。若部署環境未啟用金鑰加密，登入使用者仍可使用頁面暫存金鑰，介面會顯示暫存提示。
- Turso 保存對話標題、模型和訊息。登入後依照 Google 帳號的固定識別碼存取紀錄，同一帳號可以跨裝置查看。登出會撤銷該瀏覽器的登入工作階段。
- 訪客紀錄由瀏覽器 Cookie 識別，仍可在原瀏覽器的訪客模式查看。登入時會開啟該 Google 帳號自己的紀錄。
- 每次送出時會將最近 24 則訊息連同新訊息提供給當下選擇的模型。在同一對話切換提供者後，新提供者也會收到這段上下文。側欄仍可查看完整歷史。

## 啟用帳號金鑰儲存

執行下列命令產生 32 位元組的隨機加密金鑰。在 Vercel 的 **Settings → Environment Variables → Production** 將結果儲存為 Secret，名稱使用 `API_KEY_ENCRYPTION_KEY`，然後部署。

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

使用同一個 Turso 資料庫的部署應使用同一把加密金鑰。請安全備份。若直接更換加密金鑰，先前的 API Key 會無法解密，使用者需重新儲存。

## 團隊對話

- 登入後從左側選擇「團隊」。建立團隊後複製邀請碼，成員登入各自的帳號後貼上邀請碼即可加入。管理者可以產生新邀請碼，舊邀請碼會立即失效。已加入的成員可繼續存取團隊。
- 團隊成員可新增團隊對話並共同提問。送出後會立即更新自己的畫面。其他成員開著工作區時，瀏覽器以短請求檢查團隊版本，有變更才重新載入。一般團隊的檢查間隔為 4 至 30 秒，TeamFlow 正常連線時最多 5 秒，以便重新確認專題權限。背景分頁和離線期間會暫停檢查，回到工作區或恢復網路後立即同步。
- 每個團隊對話都有「AI 對話」和「組員聊天」。組員聊天可在成員之間即時收發，無需 API Key，其中的訊息不會納入模型請求。
- 在任一頻道輸入 `@`，可從選單選擇組員。AI 對話會把發問者、提及對象與同一對話的近期提問提供給模型，以便理解「@使用者B 剛剛提出的方案」這類引用。模型會額外收到被提及成員較早的 AI 提問。
- 每個提問使用發問者的 API Key。成員無法讀取他人的金鑰或個人對話。同一時間可以有多則提問，AI 會收到當時已發送的問題與已完成的回覆。
