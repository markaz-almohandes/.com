/**
 * مركز المهندس للصيانة - ملف المزامنة السحابية ورسائل الواتساب
 * الإصدار: V3.6
 * الوظيفة: مزامنة بيانات العملاء والأجهزة لتعمل روابط المتابعة على أي هاتف + توليد رسائل واتساب منسقة
 */
(function (global) {
    "use strict";

    const APP_VERSION = "V3.6";
    const ADMIN_PHONE = "01153796296";
    const WHATSAPP_SENDER = "01153796296";
    const FACEBOOK_LINK = "https://www.facebook.com/share/18HQKhfNTY/";

    // خدمات سحابية مجانية مفتوحة (يتم التجربة بالتتابع حتى تنجح واحدة)
    const CLOUD_PROVIDERS = [
        {
            name: "jsonblob",
            createUrl: "https://jsonblob.com/api/jsonBlob",
            getUrl: (id) => `https://jsonblob.com/api/jsonBlob/${id}`,
            updateUrl: (id) => `https://jsonblob.com/api/jsonBlob/${id}`,
            extractId: (res) => {
                const loc = res.headers.get("Location") || res.headers.get("location") || "";
                return loc.split("/").pop();
            }
        },
        {
            name: "jsonstorage",
            createUrl: "https://api.jsonstorage.net/v1/json",
            getUrl: (id) => `https://api.jsonstorage.net/v1/json/${id}`,
            updateUrl: (id) => `https://api.jsonstorage.net/v1/json/${id}`,
            extractId: (res) => {
                const loc = res.headers.get("Location") || res.headers.get("location") || "";
                return loc.split("/").pop();
            }
        }
    ];

    // ==================== 1. تجهيز البيانات المختصرة للسحابة ====================
    function buildCloudPayload(cust) {
        return {
            v: APP_VERSION,
            trackToken: cust.trackToken,
            name: cust.name,
            phone: cust.phone,
            devices: (cust.devices || []).map(d => ({
                serial: d.serial,
                type: d.type,
                fault: d.fault,
                conditionAtIntake: d.conditionAtIntake,
                status: d.status,
                cost: d.cost,
                costDescription: d.costDescription,
                customerApproved: d.customerApproved,
                approvalTime: d.approvalTime,
                warrantyActive: d.warrantyActive,
                warrantyText: d.warrantyText,
                warrantyStartTs: d.warrantyStartTs,
                warrantyDays: d.warrantyDays,
                warrantyDate: d.warrantyDate,
                warrantyEndDate: d.warrantyEndDate,
                entryDate: d.entryDate,
                repairDate: d.repairDate,
                exitDate: d.exitDate,
                photos: (d.photos || []).slice(0, 1),
                timeline: (d.timeline || []).slice(-6).map(t => ({
                    status: t.status,
                    time: t.time,
                    by: t.by || "المركز"
                }))
            }))
        };
    }

    // ==================== 2. رفع البيانات للسحابة ====================
    async function uploadCustomerCloud(cust) {
        if (!cust || !cust.trackToken) return null;
        const payload = buildCloudPayload(cust);

        for (const prov of CLOUD_PROVIDERS) {
            try {
                // تحديث إذا كان لدينا معرف سابق على نفس المزود
                if (cust.cloudProvider === prov.name && cust.cloudId) {
                    const upRes = await fetch(prov.updateUrl(cust.cloudId), {
                        method: "PUT",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(payload)
                    });
                    if (upRes.ok) return { provider: prov.name, id: cust.cloudId };
                }

                // إنشاء جديد
                const createRes = await fetch(prov.createUrl, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(payload)
                });
                if (createRes.ok) {
                    const id = prov.extractId(createRes);
                    if (id) {
                        cust.cloudProvider = prov.name;
                        cust.cloudId = id;
                        return { provider: prov.name, id };
                    }
                }
            } catch (e) {
                console.warn(`Cloud upload failed on ${prov.name}:`, e);
            }
        }

        // إذا فشلت كل الخدمات، نخزن نسخة احتياطية محلية
        try {
            localStorage.setItem("markaz_cloud_backup_" + cust.trackToken, JSON.stringify(payload));
        } catch (e) {}
        return null;
    }

    // ==================== 3. جلب البيانات من السحابة ====================
    async function downloadCustomerCloud(trackToken, cloudProvider, cloudId) {
        if (!trackToken && !cloudId) return null;

        // أولاً: محاولة السحابة المحددة سابقاً
        if (cloudProvider && cloudId) {
            const prov = CLOUD_PROVIDERS.find(p => p.name === cloudProvider);
            if (prov) {
                try {
                    const res = await fetch(prov.getUrl(cloudId));
                    if (res.ok) {
                        const data = await res.json();
                        if (data && data.devices) return data;
                    }
                } catch (e) {}
            }
        }

        // ثانياً: البحث في كل المزودين بمعرف الكود
        for (const prov of CLOUD_PROVIDERS) {
            try {
                const res = await fetch(prov.getUrl(trackToken));
                if (res.ok) {
                    const data = await res.json();
                    if (data && data.devices) return data;
                }
            } catch (e) {}
        }

        // ثالثاً: الرجوع للنسخة الاحتياطية المحلية
        try {
            const backup = localStorage.getItem("markaz_cloud_backup_" + trackToken);
            if (backup) return JSON.parse(backup);
        } catch (e) {}

        return null;
    }

    // ==================== 4. تشفير/فك تشفير الرمز المختصر داخل الرابط ====================
    function encodeTinyPayload(cust) {
        try {
            // نرسل فقط الاسم والكود والأجهزة الأساسية (بدون صور) ليبقى صغيراً جداً
            const tiny = {
                t: cust.trackToken,
                n: cust.name,
                p: cust.phone,
                d: (cust.devices || []).map(d => [
                    d.serial, d.type, d.fault, d.conditionAtIntake || "", d.status,
                    d.cost || 0, d.costDescription || "",
                    d.customerApproved === null ? -1 : (d.customerApproved ? 1 : 0),
                    d.warrantyActive ? 1 : 0, d.warrantyText || "",
                    d.warrantyStartTs || 0, d.warrantyDays || 0, d.warrantyDate || "",
                    d.entryDate || "", d.repairDate || "", d.exitDate || ""
                ])
            };
            const json = JSON.stringify(tiny);
            const utf8 = unescape(encodeURIComponent(json));
            return btoa(utf8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        } catch (e) {
            return "";
        }
    }

    function decodeTinyPayload(code) {
        try {
            if (!code) return null;
            const b64 = code.replace(/-/g, '+').replace(/_/g, '/');
            const json = decodeURIComponent(escape(atob(b64)));
            const tiny = JSON.parse(json);
            if (!tiny || !tiny.t) return null;
            return {
                trackToken: tiny.t,
                name: tiny.n,
                phone: tiny.p,
                devices: (tiny.d || []).map(arr => ({
                    serial: arr[0],
                    type: arr[1],
                    fault: arr[2],
                    conditionAtIntake: arr[3],
                    status: arr[4],
                    cost: arr[5],
                    costDescription: arr[6],
                    customerApproved: arr[7] === -1 ? null : (arr[7] === 1),
                    warrantyActive: arr[8] === 1,
                    warrantyText: arr[9],
                    warrantyStartTs: arr[10],
                    warrantyDays: arr[11],
                    warrantyDate: arr[12],
                    entryDate: arr[13],
                    repairDate: arr[14],
                    exitDate: arr[15],
                    photos: [],
                    timeline: [{ status: "آخر حالة: " + arr[4], time: arr[13] || "محدث", by: "المركز" }]
                }))
            };
        } catch (e) {
            return null;
        }
    }

    // ==================== 5. بناء رابط المتابعة الذكي (قصير + يعمل على أي موبايل) ====================
    function buildCustomerLink(siteUrl, cust, approveSerial = null) {
        const base = (siteUrl || "").split("?")[0];
        const shortUrl = `${base}?track=${encodeURIComponent(cust.trackToken)}` + (approveSerial ? `&approve=${encodeURIComponent(approveSerial)}` : "");
        // اللينك قصير جداً ونظيف، والمزامنة السحابية تعمل تلقائياً عبر uploadCustomerCloud
        return shortUrl;
    }

    // ==================== 6. رسائل الواتساب المنسقة ====================
    const HEADER = `╭━━━━━━━━━━━━━━━━━━━━━━╮\n 🛠️ *مركز المهندس للصيانة* 🛠️\n ✨ لإلكترونيات وصيانة السيارات ✨\n╰━━━━━━━━━━━━━━━━━━━━━━╯`;
    const FOOTER = `━━━━━━━━━━━━━━━━━━━━━━\n🌹 *جودة .. خبرة .. ثقة*\n📘 صفحتنا على فيسبوك:\n${FACEBOOK_LINK}\n📞 للتواصل والاستفسار: ${WHATSAPP_SENDER}\n💙 *نسعد بخدمتكم دائماً ونعتز بثقتكم*`;

    function formatMessage(body) {
        return `${HEADER}\n${body}\n${FOOTER}`;
    }

    function normalizePhone(phone) {
        let p = String(phone || "").replace(/\D/g, "");
        if (p.startsWith("0")) p = "2" + p;
        return p;
    }

    function openWhatsApp(phone, message) {
        const waUrl = `https://wa.me/${normalizePhone(phone)}?text=${encodeURIComponent(message)}`;
        window.open(waUrl, "_blank");
    }

    // أنواع الرسائل الجاهزة
    const Messages = {
        welcome(cust, newDevices, trackUrl) {
            const lines = newDevices.map(d =>
                `• جهاز: *${d.type}* - 🔹 سيريال: ${d.serial} - 🔹 العطل: ${d.fault} - 🔹 حالة الاستلام: ${d.conditionAtIntake}`
            ).join("\n");
            return formatMessage(`السلام عليكم ورحمة الله وبركاته أ/ *${cust.name}* 🌟\nأهلاً وسهلاً بكم في *مركز المهندس للصيانة لإلكترونيات السيارات* 🛠️\nيسعدنا استلام أجهزتكم وبدء فحصها بعناية فائقة.\n📋 *تفاصيل الأجهزة المستلمة:*\n${lines}\n🔗 *رابط المتابعة الموحد لحسابكم:*\n${trackUrl}\n💡 *ملحوظة:* الرابط يعرض لكم الأجهزة الحالية قيد الصيانة تلقائياً.`);
        },
        trackList(cust, activeDevices, trackUrl) {
            const lines = activeDevices.length
                ? activeDevices.map(d => `• *${d.type}* (${d.serial}) — الحالة: ${d.status}`).join("\n")
                : "لا توجد أجهزة حالية قيد المتابعة.";
            return formatMessage(`السلام عليكم ورحمة الله وبركاته أ/ *${cust.name}* 🌟\nيسعدنا إرسال رابط المتابعة الموحد لأجهزتكم الحالية لدى *مركز المهندس للصيانة*:\n🔗 *رابط المتابعة:*\n${trackUrl}\n📋 *ملخص الأجهزة الحالية:*\n${lines}\nيمكنكم الدخول على الرابط في أي وقت لمعرفة حالة الصيانة والموافقة على التكلفة وبيانات الضمان.`);
        },
        statusUpdate(cust, dev, warrantyDetails, trackUrl) {
            return formatMessage(`السلام عليكم ورحمة الله وبركاته أ/ *${cust.name}* 🌟\nتحديث جديد من *مركز المهندس للصيانة* بخصوص جهازكم:\n🔹 *رقم الجهاز:* ${dev.serial} - *النوع:* ${dev.type}\n🔹 *العطل:* ${dev.fault} - *الحالة الحالية:* ${dev.status}\n${warrantyDetails ? `🛡️ *حالة الضمان:* ${warrantyDetails}\n` : ""}🕒 *وقت التحديث:* ${new Date().toLocaleString("ar-EG")}\n🔗 *رابط متابعة جميع أجهزتكم:*\n${trackUrl}`);
        },
        costRequest(cust, dev, approveUrl) {
            return formatMessage(`السلام عليكم ورحمة الله وبركاته أ/ *${cust.name}* 🌟\nبعد الفحص الدقيق لجهازكم في *مركز المهندس للصيانة*، نحيطكم علماً بتفاصيل التكلفة المطلوبة لإتمام الإصلاح:\n🔹 *رقم الجهاز التسلسلي:* ${dev.serial} - *النوع:* ${dev.type}\n🔹 *العطل والقطعة المطلوبة:* ${dev.costDescription}\n💰 *التكلفة:* *${dev.cost} ج.م*\n⚖️ *يرجى الدخول على رابط الموافقة التالي لاختيار (موافقة) أو (رفض) التكلفة:*\n${approveUrl}\nبمجرد موافقتكم سنبدأ فوراً في إتمام الإصلاح وتجربة الجهاز بأعلى جودة 🌹`);
        },
        repairDone(cust, dev, warrantyText, endDateStr, repairNotes, trackUrl) {
            const nowStr = new Date().toLocaleString("ar-EG");
            return formatMessage(`السلام عليكم ورحمة الله وبركاته أ/ *${cust.name}* 🌟\nيسعدنا إبلاغكم بأنه تم الانتهاء من إصلاح جهازكم بنجاح واختبار جودته بعناية فائقة ✅\n🔹 *رقم الجهاز التسلسلي:* ${dev.serial} - *النوع:* ${dev.type}\n🔹 *العطل وتفاصيل الإصلاح:* ${dev.fault}${dev.costDescription ? " - " + dev.costDescription : ""}\n${repairNotes ? `🔹 *ملاحظات فنية:* ${repairNotes}\n` : ""}🛡️ *الضمان المعتمد:* ${warrantyText}\n📅 *الضمان ساري حتى:* ${endDateStr}\n🕒 *تاريخ ووقت الإصلاح:* ${nowStr}\n🔗 *رابط متابعة حالة الجهاز والضمان:*\n${trackUrl}\nنتشرف بزيارتكم لاستلام الجهاز في أي وقت يناسبكم 🌹`);
        },
        delivered(cust, dev, trackUrl) {
            const nowStr = new Date().toLocaleString("ar-EG");
            return formatMessage(`السلام عليكم ورحمة الله وبركاته أ/ *${cust.name}* 🌟\nنشكركم جزيل الشكر على ثقتكم الغالية التي نعتز بها في *مركز المهندس للصيانة* 🤝\nنحيطكم علماً بأنه تم تسليم واستلام جهازكم بالكامل:\n🔹 *رقم الجهاز التسلسلي:* ${dev.serial} - *النوع:* ${dev.type}\n🕒 *تاريخ ووقت الاستلام:* ${nowStr}\n💰 *التكلفة النهائية:* ${dev.cost > 0 ? dev.cost + " ج.م" : "حسب الاتفاق"}\n${dev.warrantyActive ? `🛡️ *الضمان الساري:* ${dev.warrantyText} (حتى ${dev.warrantyEndDate || "-"})\n` : ""}🔗 *رابط متابعة أجهزتكم وبيانات الضمان:*\n${trackUrl}\nنتمنى لكم دوام التوفيق والسلامة على الطريق 🚗✨`);
        },
        adminApproval(custName, custPhone, serial, deviceType, costDesc, cost, isApproved) {
            const nowStr = new Date().toLocaleString("ar-EG");
            return `╭━━━━━━━━━━━━━━━━━━━━━━╮\n 🔔 *إشعار فوري لإدارة المركز* 🔔\n╰━━━━━━━━━━━━━━━━━━━━━━╯\n${isApproved ? "✅ *عميل وافق على التكلفة*" : "❌ *عميل رفض التكلفة*"}\n👤 *العميل:* ${custName} - 📱 *الهاتف:* ${custPhone}\n🔹 *السيريال:* ${serial} - 🔹 *نوع الجهاز:* ${deviceType || "-"}\n🔹 *العطل/القطعة:* ${costDesc || "-"}\n💰 *التكلفة:* ${cost || 0} ج.م\n📌 *القرار:* ${isApproved ? "الموافقة (قيد الإصلاح)" : "الرفض"}\n🕒 *وقت الرد:* ${nowStr}\n*مركز المهندس للصيانة* 🛠️`;
        }
    };

    // تصدير الدوال لاستخدامها من index.html
    global.MarkazSyncWA = {
        APP_VERSION,
        ADMIN_PHONE,
        WHATSAPP_SENDER,
        FACEBOOK_LINK,
        uploadCustomerCloud,
        downloadCustomerCloud,
        encodeTinyPayload,
        decodeTinyPayload,
        buildCustomerLink,
        formatMessage,
        normalizePhone,
        openWhatsApp,
        Messages
    };
})(window);