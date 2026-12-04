jQuery(function ($) {
    'use strict';

    var endpoint = window.location.protocol + '//' + window.location.host + '/send';
    var xhrStatus = null;
    var xhrQr = null;
    var xhrLogin = null;
    var xhrAction = null;
    var xhrLogout = null;
    var xhrSession = null;
    var xhrHistory = null;
    var xhrDeleteHistory = null;
    var xhrTestSend = null;
    var refreshTimer = null;
    var historyTimer = null;
    var tableRiwayatPengiriman = null;
    var qrLoaded = false;
    var qrTimestamp = null;
    var currentAdmin = null;

    function ajaxGateway(options) {
        return $.ajax($.extend({
            cache: false,
            dataType: 'json'
        }, options));
    }

    function requestMasihAktif(xhr) {
        return !!(xhr && xhr.readyState !== 4);
    }

    function batalkanRequestGateway(xhr) {
        if (requestMasihAktif(xhr)) {
            xhr.abort();
        }
    }

    function tampilkanPesanError(xhr, pesanDefault) {
        var pesan = pesanDefault;

        if (xhr && xhr.responseJSON) {
            if (xhr.responseJSON.message) {
                pesan = xhr.responseJSON.message;
            } else if (xhr.responseJSON.pesan) {
                pesan = xhr.responseJSON.pesan;
            }
        }

        if (window.Swal) {
            Swal.fire(pesan, '', 'error');
        } else {
            window.alert(pesan);
        }
    }

    function tampilkanPesanInfo(judul, pesan) {
        if (window.Swal) {
            Swal.fire(judul, pesan, 'info');
        } else {
            window.alert(judul + '\n' + pesan);
        }
    }

    function escapeHtml(value) {
        return $('<div>').text(String(value || '')).html();
    }

    function labelStatusRiwayat(status) {
        var statusMap = {
            PROCESSING: { label: 'DIPROSES', className: 'history-status-processing' },
            SENT: { label: 'TERKIRIM', className: 'history-status-sent' },
            FAILED: { label: 'GAGAL', className: 'history-status-failed' },
            PARTIAL: { label: 'PARSIAL', className: 'history-status-partial' },
            TEXT_SENDING: { label: 'KIRIM TEKS', className: 'history-status-processing' },
            TEXT_SENT: { label: 'TEKS TERKIRIM', className: 'history-status-sent' },
            IMAGE_SENDING: { label: 'KIRIM GAMBAR', className: 'history-status-processing' },
            IMAGE_SENT: { label: 'GAMBAR TERKIRIM', className: 'history-status-sent' },
            PDF_SENDING: { label: 'KIRIM PDF', className: 'history-status-processing' },
            PDF_SENT: { label: 'PDF TERKIRIM', className: 'history-status-sent' },
            PDF_DOWNLOADING: { label: 'AMBIL PDF', className: 'history-status-processing' },
            PDF_READY: { label: 'PDF SIAP', className: 'history-status-sent' },
            RECIPIENT_RESOLVED: { label: 'PENERIMA DITEMUKAN', className: 'history-status-sent' },
            RETRYING: { label: 'MENGULANG', className: 'history-status-processing' }
        };

        return statusMap[status] || {
            label: String(status || 'UNKNOWN'),
            className: 'history-status-processing'
        };
    }

    function inisialisasiTabelRiwayat() {
        if (tableRiwayatPengiriman) {
            return tableRiwayatPengiriman;
        }

        if (!$.fn.DataTable) {
            $('#historyMessage').text('DataTables belum berhasil dimuat. Periksa koneksi CDN.');
            return null;
        }

        tableRiwayatPengiriman = $('#tableSendHistory').DataTable({
            data: [],
            columns: [
                {
                    data: 'createdAt',
                    render: function (data, type) {
                        if (type !== 'display') {
                            return data || '';
                        }

                        return escapeHtml(formatTanggalGateway(data));
                    }
                },
                {
                    data: 'noReg',
                    render: function (data, type, row) {
                        var noRegValue = row && row.source === 'TEST' ? 'UJI COBA' : (data || '-');
                        return type === 'display' ? escapeHtml(noRegValue) : noRegValue;
                    }
                },
                {
                    data: 'numberMasked',
                    render: function (data, type) {
                        return type === 'display' ? escapeHtml(data || '-') : (data || '');
                    }
                },
                {
                    data: 'fileName',
                    render: function (data, type) {
                        return type === 'display' ? escapeHtml(data || '-') : (data || '');
                    }
                },
                {
                    data: 'status',
                    render: function (data, type) {
                        var status = labelStatusRiwayat(data);

                        if (type !== 'display') {
                            return status.label;
                        }

                        return '<span class="history-status ' + status.className + '">' +
                            escapeHtml(status.label) + '</span>';
                    }
                },
                {
                    data: 'lastMessage',
                    render: function (data, type) {
                        return type === 'display' ? escapeHtml(data || '-') : (data || '');
                    }
                },
                {
                    data: null,
                    orderable: false,
                    searchable: false,
                    render: function (data, type, row) {
                        if (type !== 'display') {
                            return '';
                        }

                        var recordId = escapeHtml(row.id);
                        var statusAkhir = ['SENT', 'FAILED', 'PARTIAL'].indexOf(
                            String(row.status || '').toUpperCase()
                        ) !== -1;
                        var deleteButton = statusAkhir
                            ? '<button type="button" class="btn btn-delete-history" data-history-id="' +
                                recordId + '" title="Hapus riwayat ini"><i class="bi bi-trash"></i> Hapus</button>'
                            : '<button type="button" class="btn btn-delete-history" disabled title="Riwayat yang masih diproses tidak dapat dihapus"><i class="bi bi-trash"></i> Hapus</button>';

                        return '<div class="history-action-buttons">' +
                            '<button type="button" class="btn btn-outline-soft btn-detail-history" data-history-id="' +
                            recordId + '"><i class="bi bi-eye"></i> Detail</button>' +
                            deleteButton +
                            '</div>';
                    }
                }
            ],
            pageLength: 10,
            lengthMenu: [10, 25, 50, 100],
            order: [[0, 'desc']],
            autoWidth: false,
            scrollX: true,
            language: {
                emptyTable: 'Belum ada riwayat pengiriman.',
                info: 'Menampilkan _START_ sampai _END_ dari _TOTAL_ data',
                infoEmpty: 'Belum ada data',
                infoFiltered: '(disaring dari _MAX_ total data)',
                lengthMenu: 'Tampilkan _MENU_ data',
                loadingRecords: 'Memuat riwayat...',
                processing: 'Memproses...',
                search: 'Cari:',
                zeroRecords: 'Data riwayat tidak ditemukan',
                paginate: {
                    first: 'Awal',
                    last: 'Akhir',
                    next: 'Berikutnya',
                    previous: 'Sebelumnya'
                }
            },
            columnDefs: [
                { targets: [0, 1, 2, 4, 6], className: 'text-nowrap' }
            ]
        });

        $('#tableSendHistory tbody').on('click', '.btn-delete-history:not(:disabled)', function (event) {
            event.preventDefault();

            var rowData = tableRiwayatPengiriman
                .row($(this).closest('tr'))
                .data();

            if (rowData) {
                konfirmasiHapusRiwayat(rowData, $(this));
            }

            return false;
        });

        $('#tableSendHistory tbody').on('click', '.btn-detail-history', function (event) {
            event.preventDefault();

            var rowData = tableRiwayatPengiriman
                .row($(this).closest('tr'))
                .data();

            if (rowData) {
                tampilkanDetailRiwayat(rowData);
            }

            return false;
        });

        return tableRiwayatPengiriman;
    }

    function fileKeDataUji(file) {
        return new Promise(function (resolve, reject) {
            if (!file) {
                resolve(null);
                return;
            }

            var reader = new FileReader();

            reader.onload = function () {
                resolve({
                    name: file.name,
                    mimeType: file.type,
                    data: reader.result
                });
            };

            reader.onerror = function () {
                reject(new Error('File gagal dibaca oleh browser.'));
            };

            reader.readAsDataURL(file);
        });
    }

    function kirimPermintaanUjiCoba(payload) {
        if (requestMasihAktif(xhrTestSend)) {
            return false;
        }

        $('#testSendButton')
            .prop('disabled', true)
            .html('<span class="spinner-border spinner-border-sm me-1"></span> Mengirim...');

        $('#testSendFeedback').text('Gateway sedang mengirim pesan uji. Periksa tab Riwayat Pengiriman untuk detail proses.');

        var xhrPermintaan = null;

        xhrPermintaan = ajaxGateway({
            url: '/admin/api/test-send',
            type: 'POST',
            contentType: 'application/json',
            data: JSON.stringify(payload),
            success: function (response) {
                var sent = response && response.data && Array.isArray(response.data.sent)
                    ? response.data.sent.join(', ')
                    : 'konten uji';

                $('#testSendFeedback').text('Berhasil dikirim: ' + sent + '.');

                if (window.Swal) {
                    Swal.fire({
                        title: 'Uji coba berhasil',
                        text: response.message || 'Konten berhasil dikirim ke nomor tujuan.',
                        icon: 'success',
                        confirmButtonText: 'Tutup',
                        confirmButtonColor: '#399f70'
                    });
                } else {
                    window.alert(response.message || 'Uji coba berhasil dikirim.');
                }

                $('#testSendText').val('');
                $('#testSendImage').val('');
                $('#testSendImageCaption').val('');
                $('#testSendPdf').val('');
                $('#testSendPdfCaption').val('');

                if ($('#panelHistory').hasClass('active')) {
                    muatRiwayatPengiriman();
                }
            },
            error: function (xhr, textStatus) {
                if (textStatus === 'abort') {
                    return;
                }

                var message = xhr.responseJSON && xhr.responseJSON.message
                    ? xhr.responseJSON.message
                    : 'Uji coba gagal dikirim.';

                $('#testSendFeedback').text(message);
                tampilkanPesanError(xhr, message);

                if ($('#panelHistory').hasClass('active')) {
                    muatRiwayatPengiriman();
                }
            },
            complete: function () {
                if (xhrTestSend === xhrPermintaan) {
                    xhrTestSend = null;
                }

                $('#testSendButton')
                    .prop('disabled', false)
                    .html('<i class="bi bi-send me-1"></i> Simpan');
            }
        });

        xhrTestSend = xhrPermintaan;

        return false;
    }

    function konfirmasiSimpanUjiCoba(payload) {
        var contentTypes = [];

        if (payload.text) contentTypes.push('pesan teks');
        if (payload.image) contentTypes.push('gambar');
        if (payload.pdf) contentTypes.push('PDF');

        var summary = contentTypes.join(', ');

        if (!window.Swal) {
            if (!window.confirm('Kirim uji coba ' + summary + ' ke ' + payload.number + '?')) {
                return false;
            }

            return kirimPermintaanUjiCoba(payload);
        }

        Swal.fire({
            title: 'Simpan dan kirim uji coba?',
            text: 'Konten (' + summary + ') akan langsung dikirim ke nomor ' + payload.number + '.',
            icon: 'warning',
            showCancelButton: true,
            confirmButtonText: 'Ya, Kirim',
            cancelButtonText: 'Batal',
            confirmButtonColor: '#399f70',
            cancelButtonColor: '#a5a5a5',
            focusCancel: true
        }).then(function (result) {
            if (result.isConfirmed) {
                kirimPermintaanUjiCoba(payload);
            }
        });

        return false;
    }

    function konfirmasiHapusRiwayat(record, $button) {
        if (!record || !record.id) {
            tampilkanPesanInfo('Riwayat tidak valid', 'Data riwayat tidak dapat diidentifikasi.');
            return false;
        }

        var statusAkhir = ['SENT', 'FAILED', 'PARTIAL'].indexOf(
            String(record.status || '').toUpperCase()
        ) !== -1;

        if (!statusAkhir) {
            tampilkanPesanInfo(
                'Riwayat belum selesai',
                'Riwayat yang masih dalam proses pengiriman tidak dapat dihapus.'
            );
            return false;
        }

        if (requestMasihAktif(xhrDeleteHistory)) {
            return false;
        }

        var noReg = record.source === 'TEST' ? 'UJI COBA' : (record.noReg || '-');
        var dokumen = record.fileName || '-';

        function hapusSekarang() {
            if (requestMasihAktif(xhrDeleteHistory)) {
                return;
            }

            if ($button && $button.length) {
                $button.prop('disabled', true).html('<span class="spinner-border spinner-border-sm"></span>');
            }

            var xhrPermintaan = null;

            xhrPermintaan = ajaxGateway({
                url: '/admin/api/send-history/' + encodeURIComponent(record.id),
                type: 'DELETE',
                success: function (response) {
                    if (!response || response.success !== true) {
                        tampilkanPesanError(null, 'Riwayat gagal dihapus.');
                        return;
                    }

                    var refresh = function () {
                        muatRiwayatPengiriman();
                    };

                    if (window.Swal) {
                        Swal.fire({
                            title: 'Riwayat berhasil dihapus',
                            text: 'Catatan pengiriman ' + noReg + ' telah dihapus.',
                            icon: 'success',
                            confirmButtonText: 'Tutup',
                            confirmButtonColor: '#399f70'
                        }).then(refresh);
                    } else {
                        window.alert('Riwayat pengiriman berhasil dihapus.');
                        refresh();
                    }
                },
                error: function (xhr, textStatus) {
                    if (textStatus === 'abort') {
                        return;
                    }

                    if (xhr.status === 401) {
                        tampilkanLogin('Sesi admin berakhir. Silakan login kembali.');
                        return;
                    }

                    tampilkanPesanError(xhr, 'Riwayat pengiriman gagal dihapus.');
                    if ($button && $button.length) {
                        $button.prop('disabled', false).html('<i class="bi bi-trash"></i> Hapus');
                    }
                },
                complete: function () {
                    if (xhrDeleteHistory === xhrPermintaan) {
                        xhrDeleteHistory = null;
                    }
                }
            });

            xhrDeleteHistory = xhrPermintaan;
            return xhrPermintaan;
        }

        if (!window.Swal) {
            if (!window.confirm(
                'Hapus riwayat pengiriman ini?\nRegistrasi: ' + noReg +
                '\nDokumen: ' + dokumen +
                '\n\nData riwayat yang dihapus tidak dapat dikembalikan.'
            )) {
                return false;
            }

            hapusSekarang();
            return false;
        }

        Swal.fire({
            title: 'Hapus riwayat pengiriman?',
            html: 'Registrasi: <strong>' + escapeHtml(noReg) +
                '</strong><br>Dokumen: ' + escapeHtml(dokumen) +
                '<br><br><span>Catatan riwayat ini akan dihapus permanen. Pesan WhatsApp yang sudah terkirim tidak ditarik kembali.</span>',
            icon: 'warning',
            showCancelButton: true,
            confirmButtonText: 'Ya, Hapus',
            cancelButtonText: 'Batal',
            confirmButtonColor: '#c94b4b',
            cancelButtonColor: '#a5a5a5',
            focusCancel: true
        }).then(function (result) {
            if (result.isConfirmed) {
                hapusSekarang();
            }
        });

        return false;
    }

    function tampilkanDetailRiwayat(record) {
        var steps = Array.isArray(record.steps) ? record.steps : [];
        var html = '<div class="history-detail-header">' +
            '<div><strong>Jenis Pengiriman:</strong> ' + escapeHtml(record.source === 'TEST' ? 'Uji Coba' : 'Hasil Laboratorium') + '</div>' +
            '<div><strong>Jenis Konten:</strong> ' + escapeHtml(Array.isArray(record.contentTypes) ? record.contentTypes.join(', ') : '-') + '</div>' +
            '<div><strong>No. Registrasi:</strong> ' + escapeHtml(record.source === 'TEST' ? 'UJI COBA' : (record.noReg || '-')) + '</div>' +
            '<div><strong>Nomor Tujuan:</strong> ' + escapeHtml(record.numberMasked || '-') + '</div>' +
            '<div><strong>Dokumen:</strong> ' + escapeHtml(record.fileName || '-') + '</div>' +
            '<div><strong>Status:</strong> ' + escapeHtml(labelStatusRiwayat(record.status).label) + '</div>' +
            '</div><ol class="history-step-list">';

        steps.forEach(function (step) {
            html += '<li><div><strong>' + escapeHtml(formatTanggalGateway(step.at)) +
                '</strong> <span class="history-step-status">' +
                escapeHtml(labelStatusRiwayat(step.status).label) +
                '</span></div><div>' + escapeHtml(step.message || '-') + '</div></li>';
        });

        html += '</ol>';

        if (window.Swal) {
            Swal.fire({
                title: 'Detail Pengiriman',
                html: html,
                width: 680,
                confirmButtonText: 'Tutup',
                confirmButtonColor: '#399f70'
            });
        } else {
            var detailText = steps.map(function (step) {
                return formatTanggalGateway(step.at) + ' - ' + step.message;
            }).join('\n');

            window.alert(
                'No. Registrasi: ' + (record.noReg || '-') +
                '\nNomor Tujuan: ' + (record.numberMasked || '-') +
                '\n' + detailText
            );
        }
    }

    function perbaruiRingkasanRiwayat(records) {
        var total = records.length;
        var terkirim = records.filter(function (record) {
            return record.status === 'SENT';
        }).length;
        var gagal = records.filter(function (record) {
            return record.status === 'FAILED' || record.status === 'PARTIAL';
        }).length;
        var diproses = records.filter(function (record) {
            return record.status !== 'SENT' && record.status !== 'FAILED' && record.status !== 'PARTIAL';
        }).length;

        $('#historySummary').text(
            'Total: ' + total +
            ' | Terkirim: ' + terkirim +
            ' | Gagal/parsial: ' + gagal +
            ' | Sedang diproses: ' + diproses
        );
    }

    function muatRiwayatPengiriman() {
        if (requestMasihAktif(xhrHistory)) {
            return xhrHistory;
        }

        $('#historyMessage')
            .removeClass('history-feedback-empty')
            .text('Memuat riwayat pengiriman...');

        var xhrPermintaan = null;

        xhrPermintaan = ajaxGateway({
            url: '/admin/api/send-history',
            type: 'GET',
            data: { limit: 500 },
            success: function (response) {
                if (!response || response.success !== true) {
                    $('#historyMessage').text('Respons riwayat pengiriman tidak valid.');
                    return;
                }

                var records = Array.isArray(response.data) ? response.data : [];
                var table = inisialisasiTabelRiwayat();

                if (!table) {
                    return;
                }

                table.clear();
                table.rows.add(records);
                table.draw();

                perbaruiRingkasanRiwayat(records);
                $('#historyMessage')
                    .toggleClass('history-feedback-empty', records.length === 0)
                    .text(
                        records.length
                            ? 'Pembaruan terakhir: ' + new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
                            : 'Belum ada pengiriman yang tercatat sejak fitur ini diaktifkan.'
                    );
            },
            error: function (xhr, textStatus) {
                if (textStatus === 'abort') {
                    return;
                }

                if (xhr.status === 401) {
                    tampilkanLogin('Sesi admin berakhir. Silakan login kembali.');
                    return;
                }

                $('#historyMessage').text('Riwayat pengiriman gagal dimuat.');
                tampilkanPesanError(xhr, 'Tidak dapat mengambil riwayat pengiriman.');
            },
            complete: function () {
                if (xhrHistory === xhrPermintaan) {
                    xhrHistory = null;
                }
            }
        });

        xhrHistory = xhrPermintaan;

        return xhrPermintaan;
    }

    function hentikanPembaruanRiwayat() {
        if (historyTimer) {
            clearInterval(historyTimer);
            historyTimer = null;
        }

        batalkanRequestGateway(xhrHistory);
        xhrHistory = null;
    }

    function formatTanggalGateway(value) {
        if (!value) {
            return '-';
        }

        var parsed = new Date(value);

        if (isNaN(parsed.getTime())) {
            return String(value);
        }

        return parsed.toLocaleString('id-ID');
    }

    function kosongkanQrGateway(pesan) {
        qrLoaded = false;
        qrTimestamp = null;

        $('#qrImage')
            .addClass('hidden')
            .attr('src', '');

        $('#qrPlaceholder')
            .removeClass('hidden')
            .html(
                '<i class="bi bi-qr-code"></i>' +
                (pesan || 'QR belum tersedia. Klik Buat QR Baru.')
            );
    }

    function terapkanHakAksesAdmin(admin) {
        currentAdmin = admin || null;

        var role = String(currentAdmin && currentAdmin.role || '').toUpperCase();
        var fullAccess = role === 'EDP';
        var username = String(currentAdmin && currentAdmin.username || role || 'Administrator');

        $('#tabDiagnostic, #panelDiagnostic, #tabIntegration, #panelIntegration')
            .toggleClass('hidden', !fullAccess);

        $('#gatewayTabs').toggleClass('tabs-lab', !fullAccess);
        $('#welcomeUser').text(username);

        if (!fullAccess) {
            var activeTab = $('.tab-button[aria-selected="true"]');
            var activePanel = activeTab.attr('data-panel');

            if (activePanel === 'panelDiagnostic' || activePanel === 'panelIntegration') {
                $('.tab-button').attr('aria-selected', 'false');
                $('#tabData').attr('aria-selected', 'true');
                $('.tab-panel').removeClass('active');
                $('#panelData').addClass('active');
            }
        }
    }

    function bolehMembukaPanel(targetPanel) {
        var role = String(currentAdmin && currentAdmin.role || '').toUpperCase();

        if (role === 'EDP') {
            return true;
        }

        return ['panelData', 'panelPairing', 'panelHistory'].indexOf(targetPanel) !== -1;
    }

    function tampilkanLogin(pesan) {
        currentAdmin = null;
        $('#tabDiagnostic, #panelDiagnostic, #tabIntegration, #panelIntegration').removeClass('hidden');
        $('#gatewayTabs').removeClass('tabs-lab');

        if (refreshTimer) {
            clearInterval(refreshTimer);
            refreshTimer = null;
        }

        batalkanRequestGateway(xhrStatus);
        batalkanRequestGateway(xhrQr);
        hentikanPembaruanRiwayat();

        xhrStatus = null;
        xhrQr = null;

        $('.app-shell')
            .removeClass('dashboard-mode')
            .addClass('login-mode');

        $('#pageTitle').text('WhatsApp Gateway Laboratorium');
        $('#headerWelcome').addClass('hidden');
        $('#adminLogoutSide').addClass('hidden');

        // Pulihkan keadaan awal halaman login setelah sesi dashboard berakhir.
        $('#dashboardArea').addClass('hidden');
        $('#loginArea').removeClass('hidden');
        $('#loginForm')[0].reset();
        $('#password').val('');
        $('#loginButton')
            .prop('disabled', false)
            .text('Login');
        $('#loginError').text(pesan || '');

        // Saat login berikutnya berhasil, buka kembali tab Data Gateway.
        $('.tab-button').attr('aria-selected', 'false');
        $('#tabData').attr('aria-selected', 'true');
        $('.tab-panel').removeClass('active');
        $('#panelData').addClass('active');
    }

    function tampilkanDashboard(muatStatusAwal, admin) {
        if (admin) {
            terapkanHakAksesAdmin(admin);
        } else if (currentAdmin) {
            terapkanHakAksesAdmin(currentAdmin);
        }

        $('.app-shell')
            .removeClass('login-mode')
            .addClass('dashboard-mode');

        $('#pageTitle').text('WhatsApp Gateway Laboratorium');
        $('#headerWelcome').removeClass('hidden');
        $('#adminLogoutSide').removeClass('hidden');
        $('#loginArea').addClass('hidden');
        $('#dashboardArea').removeClass('hidden');

        if (muatStatusAwal !== false) {
            muatStatusGateway();
        }

        if (refreshTimer) {
            clearInterval(refreshTimer);
        }

        refreshTimer = setInterval(muatStatusGateway, 5000);
    }

    function perbaruiTampilanStatus(data) {
        var state = data.state || 'UNKNOWN';
        var ready = Boolean(data.ready);
        var account = data.account || {};
        var qrState = data.qrAvailable
            ? 'QR tersedia'
            : (ready ? 'WhatsApp terhubung' : state);

        $('#stateValue, #sideState, #pairingState').text(state);

        $('#stateDot')
            .removeClass('ready bad')
            .toggleClass('ready', ready)
            .toggleClass(
                'bad',
                !ready && ['ERROR', 'AUTH_FAILURE', 'DISCONNECTED'].indexOf(state) !== -1
            );

        var stateHint = 'Menunggu koneksi WhatsApp.';

        if (ready) {
            stateHint = 'WhatsApp siap mengirim dokumen.';
        } else if (data.qrAvailable) {
            stateHint = 'QR tersedia untuk dipindai.';
        } else if (state === 'RECONNECTING') {
            var retrySeconds = data.reconnectAt
                ? Math.max(0, Math.ceil((new Date(data.reconnectAt).getTime() - Date.now()) / 1000))
                : 0;

            stateHint = 'Koneksi WhatsApp terputus. Sistem mencoba menghubungkan kembali secara otomatis. Percobaan ke-' +
                (data.reconnectAttempt || 1) +
                (retrySeconds ? ' dalam ' + retrySeconds + ' detik.' : '.');
        } else if (state === 'AUTH_FAILURE') {
            stateHint = 'Autentikasi gagal. Gunakan Logout & Ganti Nomor untuk scan QR ulang.';
        } else if (state === 'DISCONNECTED' || state === 'ERROR') {
            stateHint = 'Koneksi terputus. Sistem sedang menyiapkan pemulihan otomatis.';
        }

        $('#stateHint').text(stateHint);

        $('#healthValue, #sideHealth, #diagnosticHealth').text(
            ready ? 'READY' : 'BELUM READY'
        );

        $('#qrStatus, #qrStatusText, #pairingQrState').text(qrState);

        $('#accountNumber, #sideNumber, #qrAccountNumber').text(
            account.number ? '+' + account.number : 'Belum terhubung'
        );

        $('#accountName, #sideName, #pairingAccount').text(
            account.name || 'Belum terhubung'
        );

        $('#sidePlatform, #platformValue').text(account.platform || '-');
        $('#lastQr, #lastQrShort').text(formatTanggalGateway(data.lastQrAt));
        $('#connectedAt, #diagnosticConnectedAt').text(formatTanggalGateway(data.connectedAt));
        $('#disconnectReason').text(data.lastDisconnectReason || '-');
        $('#lastError').text(data.error || 'Tidak ada error.');
        $('#welcomeUser').text(
            currentAdmin && currentAdmin.username
                ? currentAdmin.username
                : (account.name || 'Administrator')
        );

        if (data.qrAvailable) {
            if (!qrLoaded || qrTimestamp !== data.lastQrAt) {
                qrLoaded = false;
                qrTimestamp = data.lastQrAt || null;
                muatQrGateway(false);
            }
        } else if (ready) {
            kosongkanQrGateway('WhatsApp sudah terhubung dan siap digunakan.');
        } else if (qrLoaded) {
            kosongkanQrGateway('QR tidak lagi tersedia. Periksa status pairing.');
        }
    }

    function muatStatusGateway() {
        if (requestMasihAktif(xhrStatus)) {
            return xhrStatus;
        }

        var xhrPermintaan = null;

        xhrPermintaan = ajaxGateway({
            url: '/admin/api/status',
            type: 'GET',
            success: function (data) {
                if (!data || data.success !== true) {
                    $('#stateHint').text('Respons status gateway tidak valid.');
                    return;
                }

                perbaruiTampilanStatus(data);
            },
            error: function (xhr, textStatus) {
                if (textStatus === 'abort') {
                    return;
                }

                if (xhr.status === 401) {
                    tampilkanLogin('Sesi admin berakhir. Silakan login kembali.');
                    return;
                }

                $('#stateHint').text('Status gateway gagal diperbarui.');
            },
            complete: function () {
                if (xhrStatus === xhrPermintaan) {
                    xhrStatus = null;
                }
            }
        });

        xhrStatus = xhrPermintaan;

        return xhrPermintaan;
    }

    function muatQrGateway(tampilkanError) {
        if (requestMasihAktif(xhrQr)) {
            return xhrQr;
        }

        var xhrPermintaan = null;

        xhrPermintaan = ajaxGateway({
            url: '/admin/api/qr',
            type: 'GET',
            success: function (data) {
                if (!data || !data.qr) {
                    kosongkanQrGateway('QR belum tersedia. Klik Buat QR Baru.');
                    return;
                }

                $('#qrImage')
                    .attr('src', data.qr)
                    .removeClass('hidden');

                $('#qrPlaceholder').addClass('hidden');
                qrLoaded = true;
            },
            error: function (xhr, textStatus) {
                if (textStatus === 'abort') {
                    return;
                }

                if (xhr.status === 401) {
                    tampilkanLogin('Sesi admin berakhir. Silakan login kembali.');
                    return;
                }

                if (tampilkanError) {
                    tampilkanPesanInfo(
                        'QR belum tersedia',
                        (xhr.responseJSON && xhr.responseJSON.message) ||
                            'Tunggu proses pairing atau buat QR baru.'
                    );
                } else if (!qrLoaded) {
                    kosongkanQrGateway(
                        'QR belum tersedia. Klik Buat QR Baru ketika WhatsApp belum terhubung.'
                    );
                }
            },
            complete: function () {
                if (xhrQr === xhrPermintaan) {
                    xhrQr = null;
                }
            }
        });

        xhrQr = xhrPermintaan;

        return xhrPermintaan;
    }

    function kirimAksiGateway(url, data, pesanSukses, callbackSukses) {
        if (requestMasihAktif(xhrAction)) {
            return false;
        }

        $('#newQr, #restart, #switch').prop('disabled', true);

        var xhrPermintaan = null;

        xhrPermintaan = ajaxGateway({
            url: url,
            type: 'POST',
            contentType: 'application/json',
            data: JSON.stringify(data || {}),
            success: function (response) {
                var pesan = response && response.message
                    ? response.message
                    : pesanSukses;

                if (typeof callbackSukses === 'function') {
                    callbackSukses(response);
                }

                if (window.Swal) {
                    Swal.fire('Perintah diterima', pesan, 'success');
                } else {
                    window.alert(pesan);
                }

                setTimeout(muatStatusGateway, 1000);
            },
            error: function (xhr, textStatus) {
                if (textStatus === 'abort') {
                    return;
                }

                if (xhr.status === 401) {
                    tampilkanLogin('Sesi admin berakhir. Silakan login kembali.');
                    return;
                }

                tampilkanPesanError(xhr, 'Permintaan ke gateway gagal.');
            },
            complete: function () {
                if (xhrAction === xhrPermintaan) {
                    xhrAction = null;
                }

                $('#newQr, #restart, #switch').prop('disabled', false);
            }
        });

        xhrAction = xhrPermintaan;

        return false;
    }

    function konfirmasiAksiGateway(judul, pesan, url, data, pesanSukses, callbackSukses) {
        if (!window.Swal) {
            if (!window.confirm(judul + '\n' + pesan)) {
                return false;
            }

            return kirimAksiGateway(url, data, pesanSukses, callbackSukses);
        }

        Swal.fire({
            title: judul,
            text: pesan,
            icon: 'warning',
            showCancelButton: true,
            confirmButtonText: 'Lanjutkan',
            cancelButtonText: 'Batal',
            confirmButtonColor: '#399f70'
        }).then(function (result) {
            if (!result.isConfirmed) {
                return;
            }

            kirimAksiGateway(url, data, pesanSukses, callbackSukses);
        });

        return false;
    }

    function konfirmasiKeluarDashboard() {
        if (!window.Swal) {
            if (!window.confirm('Apakah Anda ingin keluar dari program ?')) {
                return false;
            }

            keluarDashboard();
            return false;
        }

        Swal.fire({
            title: 'Apakah Anda ingin keluar dari program ?',
            icon: 'warning',
            iconColor: '#f8bb86',
            showCancelButton: true,
            confirmButtonText: 'Ya',
            cancelButtonText: 'Tidak',
            confirmButtonColor: '#dd6b55',
            cancelButtonColor: '#a5a5a5',
            focusCancel: true,
            allowOutsideClick: false
        }).then(function (result) {
            if (result.isConfirmed) {
                keluarDashboard();
            }
        });

        return false;
    }

    function keluarDashboard() {
        if (requestMasihAktif(xhrLogout)) {
            return false;
        }

        var xhrPermintaan = null;

        xhrPermintaan = ajaxGateway({
            url: '/admin/logout',
            type: 'POST',
            success: function () {
                tampilkanLogin('');
            },
            error: function (xhr, textStatus) {
                if (textStatus === 'abort') {
                    return;
                }

                if (xhr.status === 401) {
                    tampilkanLogin('');
                    return;
                }

                tampilkanPesanError(xhr, 'Logout dashboard gagal.');
            },
            complete: function () {
                if (xhrLogout === xhrPermintaan) {
                    xhrLogout = null;
                }
            }
        });

        xhrLogout = xhrPermintaan;

        return false;
    }

    function salinTeksGateway(value, pesanBerhasil) {
        var teks = String(value || '');

        if (!teks) {
            tampilkanPesanInfo('Data kosong', 'Tidak ada teks yang dapat disalin.');
            return;
        }

        function tampilkanBerhasil() {
            if (window.Swal) {
                Swal.fire({
                    toast: true,
                    position: 'top-end',
                    timer: 1800,
                    showConfirmButton: false,
                    icon: 'success',
                    title: pesanBerhasil
                });
            }
        }

        function salinDenganFallback() {
            var $temporary = $('<textarea>')
                .val(teks)
                .appendTo('body')
                .trigger('select');

            var berhasil = document.execCommand('copy');

            $temporary.remove();

            if (berhasil) {
                tampilkanBerhasil();
            } else {
                tampilkanPesanError(null, 'Browser tidak dapat menyalin teks secara otomatis.');
            }
        }

        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(teks)
                .then(function () {
                    tampilkanBerhasil();
                })
                .catch(function () {
                    salinDenganFallback();
                });

            return;
        }

        salinDenganFallback();
    }

    function periksaSesiAdmin() {
        var xhrPermintaan = null;

        xhrPermintaan = ajaxGateway({
            url: '/admin/api/session',
            type: 'GET',
            success: function (data) {
                if (!data || data.success !== true || !data.admin) {
                    tampilkanLogin('');
                    return;
                }

                terapkanHakAksesAdmin(data.admin);
                tampilkanDashboard(false, data.admin);
                muatStatusGateway();
            },
            error: function (xhr, textStatus) {
                if (textStatus === 'abort') {
                    return;
                }

                tampilkanLogin('');
            },
            complete: function () {
                if (xhrSession === xhrPermintaan) {
                    xhrSession = null;
                }
            }
        });

        xhrSession = xhrPermintaan;

        return xhrPermintaan;
    }

    $('#loginForm').on('submit', function (event) {
        event.preventDefault();

        if (requestMasihAktif(xhrLogin)) {
            return false;
        }

        var username = $.trim(String($('#username').val() || ''));
        var password = String($('#password').val() || '');

        if (!username || !password) {
            $('#loginError').text('Username dan password wajib diisi.');
            return false;
        }

        var $button = $('#loginButton');
        $button
            .prop('disabled', true)
            .html('<span class="spinner-border spinner-border-sm me-1"></span> Memeriksa...');

        var xhrPermintaan = null;

        xhrPermintaan = ajaxGateway({
            url: '/admin/login',
            type: 'POST',
            contentType: 'application/json',
            data: JSON.stringify({
                username: username,
                password: password
            }),
            success: function (response) {
                $('#password').val('');
                $('#loginError').text('');

                if (!response || response.success !== true || !response.admin) {
                    $('#loginError').text('Informasi hak akses tidak diterima dari server.');
                    return;
                }

                terapkanHakAksesAdmin(response.admin);
                tampilkanDashboard(true, response.admin);
            },
            error: function (xhr, textStatus) {
                if (textStatus === 'abort') {
                    return;
                }

                $('#loginError').text(
                    (xhr.responseJSON && xhr.responseJSON.message) ||
                    'Login gagal. Periksa username dan password.'
                );
            },
            complete: function () {
                if (xhrLogin === xhrPermintaan) {
                    xhrLogin = null;
                }

                $button
                    .prop('disabled', false)
                    .html('<i class="bi bi-box-arrow-in-right me-1"></i> Login');
            }
        });

        xhrLogin = xhrPermintaan;

        return false;
    });

    $('.tab-button').on('click', function (event) {
        event.preventDefault();

        var targetPanel = $(this).attr('data-panel');

        if (!targetPanel || !$('#' + targetPanel).length) {
            return false;
        }

        if (!bolehMembukaPanel(targetPanel)) {
            tampilkanPesanError(null, 'Menu ini hanya dapat diakses oleh administrator EDP.');
            return false;
        }

        $('.tab-button').attr('aria-selected', 'false');
        $(this).attr('aria-selected', 'true');
        $('.tab-panel').removeClass('active');
        $('#' + targetPanel).addClass('active');

        if (targetPanel === 'panelDiagnostic') {
            muatStatusGateway();
        }

        if (targetPanel === 'panelHistory') {
            muatRiwayatPengiriman();

            if (historyTimer) {
                clearInterval(historyTimer);
            }

            historyTimer = setInterval(muatRiwayatPengiriman, 10000);
        } else {
            hentikanPembaruanRiwayat();
        }

        return false;
    });

    $('#testSendForm').on('submit', function (event) {
        event.preventDefault();

        if (requestMasihAktif(xhrTestSend)) {
            return false;
        }

        var number = $.trim(String($('#testSendNumber').val() || ''));
        var textMessage = $.trim(String($('#testSendText').val() || ''));
        var imageFile = $('#testSendImage')[0].files[0] || null;
        var pdfFile = $('#testSendPdf')[0].files[0] || null;

        if (!number) {
            $('#testSendFeedback').text('Nomor WhatsApp tujuan wajib diisi.');
            return false;
        }

        if (!textMessage && !imageFile && !pdfFile) {
            $('#testSendFeedback').text('Isi pesan teks atau pilih file gambar/PDF.');
            return false;
        }

        if (textMessage.length > 4000) {
            $('#testSendFeedback').text('Pesan teks maksimal 4.000 karakter.');
            return false;
        }

        if (imageFile && imageFile.size > 8 * 1024 * 1024) {
            $('#testSendFeedback').text('Ukuran gambar maksimal 8 MB.');
            return false;
        }

        if (imageFile && ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].indexOf(imageFile.type) === -1) {
            $('#testSendFeedback').text('Format gambar harus JPG, PNG, WEBP, atau GIF.');
            return false;
        }

        if (pdfFile && pdfFile.size > 16 * 1024 * 1024) {
            $('#testSendFeedback').text('Ukuran PDF maksimal 16 MB.');
            return false;
        }

        if (pdfFile && pdfFile.type !== 'application/pdf') {
            $('#testSendFeedback').text('File yang dipilih harus berupa PDF.');
            return false;
        }

        Promise.all([
            fileKeDataUji(imageFile),
            fileKeDataUji(pdfFile)
        ]).then(function (files) {
            var payload = {
                number: number,
                text: textMessage,
                image: files[0] ? {
                    name: files[0].name,
                    mimeType: files[0].mimeType,
                    data: files[0].data,
                    caption: $.trim(String($('#testSendImageCaption').val() || ''))
                } : null,
                pdf: files[1] ? {
                    name: files[1].name,
                    mimeType: files[1].mimeType,
                    data: files[1].data,
                    caption: $.trim(String($('#testSendPdfCaption').val() || ''))
                } : null
            };

            konfirmasiSimpanUjiCoba(payload);
        }).catch(function (error) {
            $('#testSendFeedback').text(error.message || 'File gagal diproses.');
            tampilkanPesanError(null, error.message || 'File gagal diproses.');
        });

        return false;
    });

    $('#refreshHistory').on('click', function (event) {
        event.preventDefault();
        muatRiwayatPengiriman();
        return false;
    });

    $('#refreshSide, #refreshDiagnostic').on('click', function (event) {
        event.preventDefault();
        muatStatusGateway();
        return false;
    });

    $('#getQr').on('click', function (event) {
        event.preventDefault();
        muatQrGateway(true);
        return false;
    });

    $('#newQr').on('click', function (event) {
        event.preventDefault();

        konfirmasiAksiGateway(
            'Buat QR baru?',
            'Client WhatsApp akan diinisialisasi ulang untuk proses pairing.',
            '/admin/api/qr',
            {},
            'Permintaan QR baru diterima. Tunggu QR muncul.'
        );

        return false;
    });

    $('#restart').on('click', function (event) {
        event.preventDefault();

        konfirmasiAksiGateway(
            'Restart koneksi WhatsApp?',
            'Sesi perangkat yang tersimpan tidak akan sengaja dihapus.',
            '/admin/api/restart',
            {},
            'Koneksi WhatsApp sedang diinisialisasi ulang.'
        );

        return false;
    });

    $('#switch').on('click', function (event) {
        event.preventDefault();

        if (!window.Swal) {
            var konfirmasi = window.prompt(
                'Ketik LOGOUT untuk menghapus sesi dan mengganti nomor WhatsApp:'
            );

            if (konfirmasi !== 'LOGOUT') {
                return false;
            }

            kirimAksiGateway(
                '/admin/api/logout-account',
                { confirm: 'LOGOUT' },
                'Sesi akun lama dihapus. Silakan scan QR dengan nomor pengganti.',
                function () {
                    kosongkanQrGateway('Sesi akun telah dilepas. Tunggu QR nomor pengganti.');
                }
            );

            return false;
        }

        Swal.fire({
            title: 'Logout & Ganti Nomor?',
            html: 'Sesi akun WhatsApp yang sekarang akan dihapus. Ketik <strong>LOGOUT</strong> untuk melanjutkan.',
            input: 'text',
            inputPlaceholder: 'LOGOUT',
            icon: 'warning',
            showCancelButton: true,
            confirmButtonText: 'Logout & Ganti Nomor',
            cancelButtonText: 'Batal',
            confirmButtonColor: '#c76240',
            preConfirm: function (value) {
                if (value !== 'LOGOUT') {
                    Swal.showValidationMessage('Ketik LOGOUT dengan tepat.');
                    return false;
                }

                return value;
            }
        }).then(function (result) {
            if (!result.isConfirmed) {
                return;
            }

            kirimAksiGateway(
                '/admin/api/logout-account',
                { confirm: result.value },
                'Sesi akun lama dihapus. Silakan scan QR dengan nomor pengganti.',
                function () {
                    kosongkanQrGateway('Sesi akun telah dilepas. Tunggu QR nomor pengganti.');
                }
            );
        });

        return false;
    });

    $('#adminLogoutSide').on('click', function (event) {
        event.preventDefault();
        konfirmasiKeluarDashboard();
        return false;
    });

    $('#copyEndpoint').on('click', function (event) {
        event.preventDefault();
        salinTeksGateway(endpoint, 'Endpoint disalin');
        return false;
    });

    $('#copyPayload').on('click', function (event) {
        event.preventDefault();
        salinTeksGateway($('#payloadExample').text(), 'Payload disalin');
        return false;
    });

    $('#serverAddress').text(window.location.hostname || '-');
    $('#sendEndpoint').text(endpoint);

    periksaSesiAdmin();
});
