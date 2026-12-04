'use strict';

var assert = require('assert');
var fs = require('fs');

var server = fs.readFileSync('server.js', 'utf8');
var gateway = fs.readFileSync('sendMessage.js', 'utf8');
var dashboard = fs.readFileSync('public/admin.html', 'utf8');
var adminCss = fs.readFileSync('public/assets/admin.css', 'utf8');
var adminScript = fs.readFileSync('public/assets/admin.js', 'utf8');
var sendHistory = fs.readFileSync('sendHistory.js', 'utf8');
var adminAccess = fs.readFileSync('adminAccess.js', 'utf8');
var envExample = fs.readFileSync('.env.example', 'utf8');

assert.match(server, /app\.post\('\/send'/, 'Existing PDF /send endpoint must remain.');
assert.match(server, /process\.env\.PORT \|\| 9001/, 'Default gateway port must be 9001.');
assert.match(server, /app\.get\('\/health'/, 'Health endpoint must remain.');
assert.match(server, /app\.get\('\/admin'/, 'Admin dashboard route must exist.');
assert.match(server, /app\.get\('\/admin\/api\/qr', requireAdmin/, 'QR retrieval must require admin.');
assert.match(server, /app\.post\('\/admin\/api\/logout-account', requireAdmin/, 'Account logout must require admin.');
assert.match(server, /app\.post\('\/admin\/api\/restart', requireAdmin/, 'Restart must require admin.');
assert.match(gateway, /PORT: 9001/, 'Gateway default port must be 9001.');
assert.match(gateway, /function getQrDataUrl\(/, 'QR state accessor must exist.');
assert.match(gateway, /async function logoutAndSwitchAccount\(/, 'Account switching lifecycle must exist.');
assert.match(gateway, /async function sendMessage\(numbers, message\)/, 'Original PDF send contract must remain.');

assert.ok(server.includes("res.sendFile(path.join(__dirname, 'public', 'admin.html'))"), 'Admin route must serve the external dashboard view.');
assert.ok(dashboard.includes('id="loginForm"'), 'Dashboard login form must exist.');
assert.ok(dashboard.includes('<h1 class="page-title" id="pageTitle">WhatsApp Gateway Laboratorium</h1>'), 'Login header must use the WhatsApp Gateway Laboratorium title.');
assert.ok(dashboard.includes('class="login-title">Login WhatsApp Gateway</h2>'), 'Login card must use the WhatsApp Gateway title.');
assert.ok(!dashboard.includes('id="resetPasswordHelp"'), 'Password reset help link must be removed from the login page.');
assert.ok(adminScript.includes("removeClass('dashboard-mode')") && adminScript.includes("addClass('login-mode')"), 'Login view must switch header to login mode.');
assert.ok(adminScript.includes("removeClass('login-mode')") && adminScript.includes("addClass('dashboard-mode')"), 'Dashboard view must switch header to dashboard mode.');
assert.ok(adminCss.includes('border: 3px solid var(--green)'), 'Login card must use the green RME outline.');
assert.ok(dashboard.includes('id="qrImage"'), 'Dashboard QR view must exist.');
assert.ok(dashboard.includes('id="restart"'), 'Dashboard restart control must exist.');
assert.ok(dashboard.includes('id="switch"'), 'Dashboard account switch control must exist.');
assert.ok(dashboard.includes('id="tabDiagnostic"'), 'Dashboard diagnostics tab must exist.');


assert.ok(adminCss.includes('font-family: var(--theme-font)'), 'Uploaded Helvetica Neue font theme must be applied.');
assert.ok(adminCss.includes('font-size: 12px;') && adminCss.includes('line-height: 1.428571;'), 'Uploaded base typography must be applied.');
assert.ok(adminCss.includes('height: var(--theme-control-height)'), 'Uploaded 24px form control sizing must be applied.');
assert.ok(adminCss.includes('--coral: rgb(253, 124, 85)'), 'Uploaded coral primary color must be applied.');
assert.ok(adminCss.includes('--theme-success: #5cb85c'), 'Uploaded success button color must be applied.');
assert.ok(adminCss.includes('--theme-info: #2196F3'), 'Uploaded info/button blue must be applied.');
assert.ok(adminCss.includes('--theme-danger: #e84646'), 'Uploaded danger button color must be applied.');


assert.ok(!dashboard.includes('DOKUMEN / MENU GATEWAY'), 'Sidebar document/menu block must be removed.');
assert.ok(dashboard.includes('id="tabData"') && dashboard.includes('id="tabPairing"') && dashboard.includes('id="tabDiagnostic"') && dashboard.includes('id="tabIntegration"'), 'All gateway navigation tabs must be available in the top navigation.');
assert.ok(dashboard.includes('id="panelData"') && dashboard.includes('id="panelPairing"') && dashboard.includes('id="panelDiagnostic"') && dashboard.includes('id="panelIntegration"'), 'Each top navigation tab must have a corresponding content panel.');
assert.ok(dashboard.includes('id="adminLogoutSide" class="dashboard-logout hidden"'), 'Logout action must use the fixed vertical side tab.');
assert.ok(adminCss.includes('position: fixed;') && adminCss.includes('left: 0;') && adminCss.includes('width: 43px;') && adminCss.includes('height: 80px;'), 'Logout tab must be vertically fixed at the left edge.');
assert.ok(adminCss.includes('transform: rotate(-90deg);'), 'Logout label must be displayed vertically.');
assert.ok(adminScript.includes("$('#adminLogoutSide').addClass('hidden')") && adminScript.includes("$('#adminLogoutSide').removeClass('hidden')"), 'Logout tab must only appear after administrator login.');
assert.ok(adminScript.includes("$('.tab-button').on('click'"), 'Top navigation must use a unified tab handler.');


assert.ok(server.includes("app.use('/assets', express.static("), 'Dashboard assets must be served from a dedicated assets path.');
assert.ok(dashboard.includes('href="/assets/admin.css"'), 'Dashboard must load an external stylesheet.');
assert.ok(dashboard.includes('src="/assets/admin.js"'), 'Dashboard must load an external JavaScript file.');
assert.ok(!dashboard.includes('<script>'), 'Dashboard view must not contain an inline application script.');
assert.ok(adminScript.startsWith("jQuery(function ($) {"), 'Dashboard script must use the RSUIK jQuery wrapper.');
assert.ok(adminScript.includes("'use strict';"), 'Dashboard script must enable strict mode.');
assert.ok(adminScript.includes('var xhrStatus = null;') && adminScript.includes('var xhrLogin = null;'), 'Dashboard script must keep explicit AJAX request references.');
assert.ok(adminScript.includes('function tampilkanPesanError(xhr, pesanDefault)'), 'Dashboard script must use the shared error-message helper.');
assert.ok(adminScript.includes('function muatStatusGateway()'), 'Dashboard status loading must use a named function.');
assert.ok(adminScript.includes('error: function (xhr, textStatus)'), 'Dashboard AJAX must handle request errors explicitly.');
assert.ok(adminScript.includes('complete: function ()'), 'Dashboard AJAX must reset request state in complete handlers.');
assert.ok(adminScript.includes('xhr.abort();'), 'Dashboard script must support aborting active requests.');
assert.ok(adminCss.includes('"Helvetica Neue", Helvetica, Arial, sans-serif'), 'Dashboard stylesheet must retain the supplied RSUIK typography.');
assert.ok(adminCss.includes('--theme-control-height: 24px'), 'Dashboard stylesheet must retain the supplied form-control sizing.');

assert.ok(adminCss.includes('margin: 0 0 10px;'), 'Top gateway navigation must align with the Unit/Gateway section header.');


assert.ok(adminScript.includes("function konfirmasiKeluarDashboard()"), 'Logout must use a dedicated confirmation function.');
assert.ok(adminScript.includes("Apakah Anda ingin keluar dari program ?"), 'Logout confirmation title must match the supplied reference.');
assert.ok(adminScript.includes("confirmButtonText: 'Ya'") && adminScript.includes("cancelButtonText: 'Tidak'"), 'Logout confirmation must provide Ya and Tidak choices.');
assert.ok(adminScript.includes("icon: 'warning'") && adminScript.includes("confirmButtonColor: '#dd6b55'") && adminScript.includes("cancelButtonColor: '#a5a5a5'"), 'Logout confirmation must use the RSUIK warning and button colors.');
assert.ok(adminScript.includes("konfirmasiKeluarDashboard();"), 'Logout button must request confirmation before ending the session.');
assert.ok(adminScript.includes("keluarDashboard();") && adminScript.includes("if (result.isConfirmed)"), 'Logout request must only run after the confirmation is accepted.');
assert.ok(adminScript.includes("$('#loginForm')[0].reset();") && adminScript.includes("$('#password').val('');"), 'Returning to login must reset credentials and form state.');
assert.ok(adminScript.includes("$('#panelData').addClass('active');"), 'Returning to login must reset the next dashboard view to Data Gateway.');
assert.ok(adminCss.includes('.app-shell.login-mode #loginArea') && adminCss.includes('.app-shell.login-mode #dashboardArea'), 'Login mode must explicitly restore its layout independently of dashboard mode.');
assert.ok(adminCss.includes('.swal2-popup') && adminCss.includes('.swal2-styled.swal2-confirm'), 'Logout confirmation must use the application typography and theme.');


assert.ok(adminCss.includes('.tabs .tab-button[aria-selected="true"]'), 'Selected navigation tab must have a dedicated active style.');
assert.ok(adminCss.includes('background-color: var(--blue);') && adminCss.includes('background-color: var(--red);'), 'Selected navigation tab must be blue and inactive tabs must be red.');
assert.ok(adminScript.includes("$('.tab-button').attr('aria-selected', 'false');") && adminScript.includes("$(this).attr('aria-selected', 'true');"), 'Clicking a navigation tab must update the selected state.');
assert.ok(dashboard.includes('id="tabData" role="tab" aria-selected="true"') && dashboard.includes('id="tabPairing" role="tab" aria-selected="false"'), 'Data Gateway must be initially selected and other tabs initially inactive.');


assert.match(server, /app\.get\('\/admin\/api\/send-history', requireAdmin/, 'Send history API must require admin authentication.');
assert.ok(server.includes('sendHistory.ambilRiwayat(limit)'), 'Send history API must read persisted delivery records.');
assert.ok(gateway.includes("require('./sendHistory')"), 'WhatsApp sender must record send history.');
assert.ok(gateway.includes("onProgress('PDF_DOWNLOADING'"), 'PDF download stage must be recorded.');
assert.ok(gateway.includes("onProgress('RECIPIENT_RESOLVED'"), 'Recipient resolution stage must be recorded.');
assert.ok(gateway.includes("onProgress('SENT'"), 'Successful delivery stage must be recorded.');
assert.ok(sendHistory.includes("numberMasked: samarkanNomor(data.number)"), 'Stored delivery history must mask recipient phone numbers.');
assert.ok(sendHistory.includes("maxRecords = 1000") || sendHistory.includes("SEND_HISTORY_MAX_RECORDS"), 'Delivery history must have a bounded retention size.');
assert.ok(dashboard.includes('id="tabHistory"') && dashboard.includes('id="panelHistory"'), 'Dashboard must include a delivery history tab and panel.');
assert.ok(dashboard.includes('id="tableSendHistory"') && dashboard.includes('id="refreshHistory"'), 'Delivery history panel must contain a DataTable and refresh button.');
assert.ok(dashboard.includes('https://cdn.datatables.net/3.1.6/css/dataTables.bootstrap5.min.css'), 'Dashboard must load the DataTables Bootstrap 5 stylesheet.');
assert.ok(dashboard.includes('https://cdn.datatables.net/3.1.6/js/dataTables.bootstrap5.min.js'), 'Dashboard must load the DataTables Bootstrap 5 script.');
assert.ok(adminScript.includes("function muatRiwayatPengiriman()") && adminScript.includes("$('#tableSendHistory').DataTable("), 'Dashboard must load delivery history with DataTables.');
assert.ok(adminScript.includes("url: '/admin/api/send-history'"), 'DataTable must load data from the authenticated history endpoint.');


assert.ok(adminScript.includes("function perbaruiRingkasanRiwayat(records)"), 'History summary must be displayed in the dashboard.');
assert.ok(adminScript.includes("record.status !== 'SENT' && record.status !== 'FAILED'"), 'All non-final history stages must be counted as processing.');
assert.ok(adminScript.includes("setInterval(muatRiwayatPengiriman, 10000)"), 'History table must refresh automatically while its tab is open.');
assert.ok(sendHistory.includes("replace(/\\D/g, '')"), 'History store must strip non-digit characters before masking phone numbers.');
assert.ok(sendHistory.includes("mode: 0o600"), 'History file must be written with restrictive file permissions.');


assert.ok(!dashboard.includes('id="resetPasswordHelp"') && !dashboard.includes('Reset Password'), 'Login page must not display Reset Password.');
assert.ok(!adminScript.includes("$('#resetPasswordHelp')"), 'Reset Password click handler must be removed.');
assert.ok(!adminCss.includes('.reset-row'), 'Reset Password styling must be removed.');
assert.ok(adminCss.includes('grid-template-columns: repeat(5, minmax(0, 1fr));'), 'Gateway tabs must use five equal-width columns.');
assert.ok(adminCss.includes('.tabs .tab-button + .tab-button') && adminCss.includes('margin: 0;'), 'Gateway tabs must not add per-button margins that change widths.');
assert.ok(adminCss.includes('height: 36px;') && adminCss.includes('white-space: normal;'), 'Gateway tabs must have consistent height and support wrapped labels.');


assert.ok(gateway.includes("require('./reconnectPolicy')"), 'Gateway must load automatic reconnect policy.');
assert.ok(gateway.includes('function jadwalkanReconnect(reason)'), 'Disconnected WhatsApp must schedule automatic reconnection.');
assert.ok(gateway.includes('async function jalankanReconnectOtomatis()'), 'Gateway must recreate the WhatsApp client automatically.');
assert.ok(gateway.includes('function mulaiConnectionWatchdog()'), 'Gateway must monitor connection state periodically.');
assert.ok(gateway.includes("jadwalkanReconnect('Event disconnected: ' + lastDisconnectReason)"), 'Disconnected event must trigger reconnect scheduling.');
assert.ok(gateway.includes('WATCHDOG_INTERVAL_MS: 15000'), 'Connection watchdog must run periodically.');
assert.ok(gateway.includes('reconnectAttempt: reconnectAttempt'), 'Status API data must expose reconnect attempts.');
assert.ok(gateway.includes('async function shutdownWhatsApp()'), 'Reconnect timers and WhatsApp client must stop gracefully on system shutdown.');
assert.ok(server.includes('shutdownWhatsApp'), 'HTTP server shutdown must stop the reconnect supervisor.');
assert.ok(adminScript.includes("state === 'RECONNECTING'"), 'Dashboard must explain automatic reconnect state.');
assert.ok(adminScript.includes('data.reconnectAttempt'), 'Dashboard must show reconnect attempt count.');


assert.ok(gateway.includes('async function initializeClientWithTimeout(targetClient)'), 'Client initialization must have a timeout so the reconnect supervisor cannot hang indefinitely.');
assert.ok(gateway.includes("retryNeeded = true;") && gateway.includes("currentState === 'DISCONNECTED'"), 'A client that disconnects during initialization must be scheduled for another retry.');
assert.ok(gateway.includes("new Date(Date.now() + waitMs).toISOString()"), 'Reconnect status must expose the next retry time.');
assert.ok(gateway.includes("WATCHDOG_INTERVAL_MS: 15000") && gateway.includes("getState()"), 'Watchdog must periodically inspect the real WhatsApp client state.');



















assert.ok(dashboard.includes('<title>WhatsApp Gateway Laboratorium · RSUIK</title>'), 'Browser title must use WhatsApp Gateway Laboratorium.');
assert.ok(dashboard.includes('id="pageTitle">WhatsApp Gateway Laboratorium</h1>'), 'Header title must use WhatsApp Gateway Laboratorium.');
assert.ok(dashboard.includes('<link rel="icon" type="image/png" href="http://192.168.0.16/serverx/assets/public/img/banner/rsi.png">'), 'RSUIK logo must be used as the browser tab favicon.');
assert.ok(!dashboard.slice(dashboard.indexOf('<header class="topbar">'), dashboard.indexOf('</header>')).includes('<img'), 'RSUIK logo must not be displayed inside the page header.');
assert.ok(dashboard.includes('Login WhatsApp Gateway'), 'Login card title must no longer say Login RME.');
assert.ok(adminScript.includes("$('#pageTitle').text('WhatsApp Gateway Laboratorium');") && !adminScript.includes("Pengelolaan Gateway WhatsApp Laboratorium"), 'Login and dashboard transitions must preserve the new application title.');
assert.ok(!adminCss.includes('.topbar-logo'), 'Header logo layout styles must be removed after moving the image to the browser favicon.');


assert.ok(dashboard.includes('class="send-history-summary mt-2 mb-2"'), 'History summary must use the original compact single-line layout.');
assert.ok(dashboard.includes('class="table-responsive"'), 'History table must use the original responsive table wrapper.');
assert.ok(dashboard.includes('<th>Dokumen PDF</th>'), 'History table must retain the original PDF document column heading.');
assert.ok(!dashboard.includes('Konten / Dokumen') && !dashboard.includes('history-table-wrap'), 'Polished history-specific layout wrappers must be removed.');
assert.ok(adminScript.includes("$('#historySummary').text("), 'History totals must be displayed as a compact summary line.');
assert.ok(adminScript.includes("data: 'fileName'") && !adminScript.includes('function renderDokumenRiwayat'), 'Document file names must use the original plain-text table renderer.');
assert.ok(adminScript.includes('scrollX: true') && !adminScript.includes("topStart: 'pageLength'"), 'History table must use the original DataTables control layout.');
assert.ok(adminCss.includes('.send-history-summary {') && adminCss.includes('border: 1px solid #d7ddd8;'), 'History summary must restore the original plain bordered strip.');
assert.ok(!adminCss.includes('/* Delivery history: balanced summary cards'), 'Polished history-specific CSS must be removed.');


assert.ok(gateway.includes("var previousLifecycle = activeLifecycleOperation;"), 'Logout must capture an active reset before taking control.');
assert.ok(gateway.includes("var logoutGeneration = ++lifecycleGeneration;"), 'Logout must invalidate an in-flight reset/reconnect generation.');
assert.ok(gateway.includes("mulaiOperasiLifecycle('LOGOUT', logoutGeneration)"), 'Logout must take exclusive ownership of the lifecycle.');
assert.ok(gateway.includes("await tungguOperasiLifecycle(previousLifecycle, 15000)"), 'Logout must wait for the superseded lifecycle before opening a new browser.');
assert.ok(gateway.includes("await tungguReconnectBerjalan(15000)"), 'Logout must wait for the auto reconnect worker to stop.');
assert.ok(gateway.includes("oldClient.logout().catch") && gateway.includes("tungguPromiseDenganTimeout(") && gateway.includes("5000"), 'Logout must bound the old-account logout request before force-closing its client.');
assert.ok(gateway.includes("if (activeLifecycleOperation === operation)"), 'A stale reset must not clear a newer logout lock.');
assert.ok(gateway.includes("Proses reset sebelumnya belum selesai"), 'A timed-out reset cancellation must return an actionable error.');
assert.ok(gateway.includes("if (!lifecycleMasihAktif(operation))"), 'A superseded reset must stop before creating or mutating the new client.');


assert.ok(gateway.includes("require('./clientLifecycle')"), 'Gateway must use the bounded WhatsApp client lifecycle helper.');
assert.ok(gateway.includes('async function tutupClientWhatsApp(targetClient, label)'), 'Gateway must log and centralize bounded WhatsApp client shutdown.');
assert.ok(gateway.includes('var activeDeliveryCount = 0;') && gateway.includes('var restartRequested = false;'), 'Gateway must track active deliveries and pending restarts.');
assert.ok(gateway.includes('async function tungguPengirimanAktif(timeoutMs)'), 'Manual restart must wait for active deliveries to finish.');
assert.ok(gateway.includes('config.RESTART_SEND_DRAIN_TIMEOUT_MS: 20000') || gateway.includes('RESTART_SEND_DRAIN_TIMEOUT_MS: 20000'), 'Manual restart must have a bounded send-drain timeout.');
assert.ok(gateway.includes('async function resetClientInternal()') && gateway.includes('async function resetClient(options)'), 'Internal protocol recovery must be separate from administrator restart drain.');
assert.ok(gateway.includes("resetClient({ skipSendDrain: true })"), 'Protocol retries inside an active delivery must bypass the manual send-drain lock.');
assert.ok(gateway.includes('async function sendMessageInternal(') && gateway.includes('async function sendTestMessageInternal('), 'Production and test sends must run through the active-delivery counter.');
assert.ok(gateway.includes("jalankanPengirimanAktif('laboratorium'") && gateway.includes("jalankanPengirimanAktif('uji coba'"), 'All outbound WhatsApp deliveries must be tracked.');
assert.ok(gateway.includes("tutupClientWhatsApp(oldClient, 'manual restart')"), 'Manual restart must use the bounded browser close helper.');
assert.ok(gateway.includes("CLIENT_DESTROY_TIMEOUT_MS: 8000"), 'Browser destruction must have a finite timeout.');
assert.ok(server.includes("error.code === 'SEND_IN_PROGRESS' ? 409 : 500"), 'Restart endpoint must report active-delivery conflicts clearly.');
assert.ok(server.includes('Pengiriman aktif telah selesai'), 'Restart endpoint must report the send-drain behavior.');


assert.match(server, /app\.delete\('\/admin\/api\/send-history\/:id', requireAdmin/, 'Deleting a history record must require an admin session.');
assert.ok(server.includes("sendHistory.hapusRiwayat(recordId)"), 'History delete route must use the persistent history repository.');
assert.ok(server.includes("result.status === 'IN_PROGRESS'"), 'History delete route must refuse records that are still being processed.');
assert.ok(sendHistory.includes('function hapusRiwayat(recordId)'), 'History storage must expose a single-record delete operation.');
assert.ok(sendHistory.includes("var statusAkhir = ['SENT', 'FAILED', 'PARTIAL']"), 'Only completed history records may be deleted.');
assert.ok(adminScript.includes('btn-delete-history'), 'History table must provide a delete action on each completed row.');
assert.ok(adminScript.includes("type: 'DELETE'"), 'Frontend delete action must call the DELETE endpoint.');
assert.ok(adminScript.includes('Hapus riwayat pengiriman?') && adminScript.includes('Ya, Hapus'), 'History deletion must require explicit confirmation.');
assert.ok(adminScript.includes('Pesan WhatsApp yang sudah terkirim tidak ditarik kembali.'), 'Delete confirmation must clarify that sent WhatsApp messages are not recalled.');
assert.ok(adminCss.includes('.btn-delete-history') && adminCss.includes('.history-action-buttons'), 'Delete action must use the compact RSUIK button styling.');


assert.ok(server.includes("var adminAccounts = adminAccess.createAccounts(process.env);"), 'Dashboard must load separate LAB and EDP credentials.');
assert.ok(server.includes("app.get('/admin/api/session', requireAdmin"), 'Dashboard session endpoint must return the authenticated role.');
assert.ok(server.includes('function requireFullAdmin(req, res, next)'), 'Backend must provide a full-access authorization guard.');
assert.ok(server.includes("app.post('/admin/api/test-send', requireFullAdmin"), 'Test-send integration must be restricted to EDP.');
assert.ok(server.includes("adminAccess.permissionsFor(identity.role)"), 'Login response must include role-based permissions.');
assert.ok(server.includes("if (req.admin.role !== 'EDP')"), 'LAB status API must not expose EDP diagnostic error details.');
assert.ok(server.includes('lastDisconnectReason: null'), 'LAB status API must redact the diagnostic disconnect reason.');
assert.ok(adminScript.includes('currentAdmin.username'), 'The dashboard welcome label must retain the authenticated username, not the linked WhatsApp account name.');
assert.ok(server.includes("sessions.set(token, session);") && server.includes('role: identity.role'), 'Admin sessions must retain the authenticated role.');
assert.ok(adminAccess.includes("role: 'LAB'") && adminAccess.includes("role: 'EDP'"), 'Credential provider must distinguish LAB and EDP roles.');
assert.ok(adminScript.includes('function terapkanHakAksesAdmin(admin)'), 'Dashboard must apply menu visibility based on the authenticated role.');
assert.ok(adminScript.includes("$('#tabDiagnostic, #panelDiagnostic, #tabIntegration, #panelIntegration')"), 'LAB must not see Diagnostics and Integration tabs/panels.');
assert.ok(adminScript.includes('function bolehMembukaPanel(targetPanel)'), 'Frontend tab handler must enforce the role-specific panel allowlist.');
assert.ok(adminScript.includes("url: '/admin/api/session'"), 'Page reload must restore the authenticated role from the session endpoint.');
assert.ok(adminScript.includes('response.admin'), 'Login must use the role returned by the server.');
assert.ok(adminCss.includes('.tabs.tabs-lab') && adminCss.includes('repeat(3, minmax(0, 1fr))'), 'LAB navigation must lay out exactly three allowed menu buttons.');
assert.ok(dashboard.includes('id="gatewayTabs"'), 'Gateway tab container must support role-specific navigation layout.');
assert.ok(envExample.includes('GATEWAY_ADMIN_LAB_PASSWORD=') && envExample.includes('GATEWAY_ADMIN_EDP_PASSWORD='), 'Environment example must document both role passwords without hardcoding live credentials.');

assert.ok(server.includes("if (!adminAccounts.length && !adminToken)"), 'Startup warning must use the configured LAB/EDP account collection rather than the removed legacy variable.');
assert.ok(!/\badminPassword\b/.test(server), 'Server startup must not reference the removed adminPassword variable.');
console.log('Admin dashboard contracts passed.');
