// main.js
const esriConfig = await $arcgis.import("@arcgis/core/config.js");
const FeatureLayer = await $arcgis.import("@arcgis/core/layers/FeatureLayer.js");
const GraphicsLayer = await $arcgis.import("@arcgis/core/layers/GraphicsLayer.js");
const Graphic = await $arcgis.import("@arcgis/core/Graphic.js");
const ClassBreaksRenderer = await $arcgis.import("@arcgis/core/renderers/ClassBreaksRenderer.js");
const UniqueValueRenderer = await $arcgis.import("@arcgis/core/renderers/UniqueValueRenderer.js");
const FeatureFilter = await $arcgis.import("@arcgis/core/layers/support/FeatureFilter.js");
const reactiveUtils = await $arcgis.import("@arcgis/core/core/reactiveUtils.js");
const IdentityManager = await $arcgis.import("@arcgis/core/identity/IdentityManager.js");

import { API_KEY, GOV_URL, ISSUES_URL } from "./config.js";

// تسجيل التوكن بشكل مركزي لتخطي حظر حماية الطبقات الخاصة Private Layers
IdentityManager.registerToken({
    server: "https://services3.arcgis.com",
    token: API_KEY
});

esriConfig.apiKey = API_KEY;

// ربط عناصر واجهة التحكم والـ DOM المحدثة بالتبويبات
const output = document.getElementById("output");
const statusNotice = document.getElementById("statusNotice");
const incidentTypeSelect = document.getElementById("incidentType");
const descriptionInput = document.getElementById("incidentDescription");
const startReportingBtn = document.getElementById("startReportingBtn");
const issueFilter = document.getElementById("issueFilter");
const totalIssuesCount = document.getElementById("totalIssuesCount");
const visibleIssuesCount = document.getElementById("visibleIssuesCount");

let reportingMode = false;

// تهيئة الخريطة والنافذة المستضافة
const viewElement = document.querySelector("arcgis-map");
await viewElement.componentOnReady();
const map = viewElement.map;
const mapView = viewElement.view;

// ---------------------------------------------------------
// الجزء 1: رندر تلوين المحافظات تبعا لحجم المساحة Area_KM2
// ---------------------------------------------------------
const govRenderer = new ClassBreaksRenderer({
    field: "Area_KM2", 
    classBreakInfos: [
        {
            minValue: 0,
            maxValue: 15000,
            symbol: { type: "simple-fill", color: "#2a4365", outline: { color: "#475569", width: 1 }, opacity: 0.7 },
            label: "محافظات ذات مساحة صغيرة"
        },
        {
            minValue: 15001,
            maxValue: 40000,
            symbol: { type: "simple-fill", color: "#1e3a8a", outline: { color: "#475569", width: 1 }, opacity: 0.7 },
            label: "محافظات ذات مساحة متوسطة"
        },
        {
            minValue: 40001,
            maxValue: 300000,
            symbol: { type: "simple-fill", color: "#311042", outline: { color: "#475569", width: 1 }, opacity: 0.7 },
            label: "محافظات ذات مساحة شاسعة"
        }
    ]
});

const governoratesLayer = new FeatureLayer({
    url: GOV_URL,
    title: "Egypt Governorates",
    outFields: ["*"],
    renderer: govRenderer,
    popupTemplate: {
        title: "محافظة: {name_ar}", 
        content: `
            <div style="font-size: 13px; line-height: 1.6;">
                <b>الاسم الإنجليزي:</b> {name_en}<br>
                <b>المساحة المرصودة هندسياً:</b> {Area_KM2} كم²
            </div>
        `
    }
});

// ---------------------------------------------------------
// الجزء 2: رندر نقاط البلاغات التشغيلية الآمن مع الرمز الافتراضي
// ---------------------------------------------------------
const issuesRenderer = new UniqueValueRenderer({
    field: "issuetype", 
    defaultSymbol: { 
        type: "simple-marker", 
        color: "#f59e0b", // برتقالي تحذيري زاهي للاحتياط الفوري لضمان الرؤية
        size: 14, 
        outline: { color: "#ffffff", width: 2 } 
    },
    uniqueValueInfos: [
        {
            value: "personal", 
            symbol: { type: "simple-marker", color: "#38bdf8", size: 13, outline: { color: "white", width: 1.5 } },
            label: "Personal Issue"
        },
        {
            value: "dangrous", 
            symbol: { type: "simple-marker", color: "#ef4444", size: 14, outline: { color: "white", width: 2 } },
            label: "Dangerous Issue"
        }
    ]
});

const operationalIssuesLayer = new FeatureLayer({
    url: ISSUES_URL,
    title: "Reported Incidents Layer",
    outFields: ["*"],
    renderer: issuesRenderer,
    popupTemplate: {
        title: "البيانات المسجلة للبلاغ",
        content: "{*}" 
    }
});

const tempIncidentsLayer = new GraphicsLayer({ title: "Draft Markers", listMode: "hide" });
map.addMany([governoratesLayer, operationalIssuesLayer, tempIncidentsLayer]);

// ميكانيكية الزووم التلقائي دون تعارض المكونات
Promise.all([governoratesLayer.when(), mapView.when()]).then(() => {
    if (governoratesLayer.fullExtent) {
        mapView.goTo(governoratesLayer.fullExtent).catch((e) => console.log("Zoom error:", e));
    }
}).catch((err) => {
    console.error("Initialization pipeline holding:", err);
});

// ---------------------------------------------------------
// ربط محرك البحث بالحقول الجدولية
// ---------------------------------------------------------
const searchWidget = document.getElementById("searchWidget");
await searchWidget.componentOnReady();
searchWidget.sources = [{
    layer: governoratesLayer,
    searchFields: ["name_ar", "name_en"], 
    displayField: "name_ar",
    exactMatch: false,
    outFields: ["*"],
    name: "مؤشر بحث المحافظات",
    placeholder: "ابحث باسم المحافظة (القاهرة، الإسكندرية...)"
}];

// ---------------------------------------------------------
// معالجة الأحداث وإدراج البلاغات التشغيلية الجديدة
// ---------------------------------------------------------
mapView.on("click", (event) => {
    if (!reportingMode) return;

    tempIncidentsLayer.removeAll(); 

    const issueType = incidentTypeSelect.value;
    const description = descriptionInput.value.trim() || "لم يتم توفير تفاصيل إضافية.";
    const color = issueType === "personal" ? "#38bdf8" : "#ef4444";

    const incidentGraphic = new Graphic({
        geometry: event.mapPoint,
        symbol: {
            type: "simple-marker",
            color: color,
            size: 14,
            outline: { color: "white", width: 2 }
        },
        attributes: {
            "issuetype": issueType,     
            "description": description, 
            "reportedat": new Date().getTime() 
        }
    });

    tempIncidentsLayer.add(incidentGraphic);
    statusNotice.kind = "brand";
    output.innerHTML = `موضع البلاغ جاهز، اضغط على <b>'حفظ وتأكيد البلاغ'</b> لترحيله للسيرفر.`;
});

startReportingBtn.addEventListener("click", async () => {
    if (reportingMode && tempIncidentsLayer.graphics.length > 0) {
        statusNotice.kind = "info";
        output.innerHTML = "جاري الاتصال بخادم المعطيات الجغرافية لتسجيل الإحداثيات...";
        
        try {
            const featuresToSave = tempIncidentsLayer.graphics.toArray();
            const result = await operationalIssuesLayer.applyEdits({
                addFeatures: featuresToSave
            });

            if (result.addFeatureResults.length > 0 && !result.addFeatureResults[0].error) {
                tempIncidentsLayer.removeAll();
                descriptionInput.value = "";
                statusNotice.kind = "success";
                output.innerHTML = "تم حفظ الإحداثيات والوصف في قاعدة البيانات بنجاح!";
                updateDashboardCounts();
            } else {
                const errorLog = result.addFeatureResults[0].error;
                statusNotice.kind = "negative";
                output.innerHTML = `خطأ الخادم المستضيف: ${errorLog.message}`;
            }
        } catch (error) {
            console.error("ApplyEdits Error Log:", error);
            statusNotice.kind = "negative";
            output.innerHTML = "فشل الإرسال، يرجى تفعيل (Enable Editing) في صلاحيات الطبقة بـ ArcGIS Online.";
        }
    }

    reportingMode = !reportingMode;
    startReportingBtn.innerText = reportingMode ? "حفظ وتأكيد البلاغ" : "بدء نمط إرسال بلاغ";
    startReportingBtn.appearance = reportingMode ? "solid" : "outline";
    startReportingBtn.kind = reportingMode ? "danger" : "brand";
    
    if (reportingMode) {
        statusNotice.kind = "warning";
        output.innerHTML = "<b>الالتقاط مفعل:</b> انقر فوق أي موقع جغرافي على سطح الخريطة لتثبيت الإبرة.";
    }
});

// ---------------------------------------------------------
// الفلترة الديناميكية الذكية لطبقة البلاغات التابعة للتبويب الثاني
// ---------------------------------------------------------
let issuesLayerView;
mapView.whenLayerView(operationalIssuesLayer).then((layerView) => {
    issuesLayerView = layerView;
}).catch((err) => console.log("LayerView sync pending:", err));

issueFilter.addEventListener("calciteSelectChange", (event) => {
    const selectedType = event.target.value;
    if (!issuesLayerView) return;
    
    const whereClause = selectedType === "All" ? "1=1" : `issuetype = '${selectedType}' OR IssueType = '${selectedType}'`;
    issuesLayerView.filter = new FeatureFilter({
        where: whereClause
    });
});

// ---------------------------------------------------------
// محرك لوحة الإحصائيات الذكية
// ---------------------------------------------------------
async function updateDashboardCounts() {
    if (operationalIssuesLayer.loadStatus === "failed") return;

    try {
        const totalQuery = operationalIssuesLayer.createQuery();
        totalQuery.where = "1=1";
        const totalCount = await operationalIssuesLayer.queryFeatureCount(totalQuery);
        totalIssuesCount.innerHTML = totalCount;

        const extentQuery = operationalIssuesLayer.createQuery();
        extentQuery.geometry = mapView.extent;
        extentQuery.spatialRelationship = "intersects";
        const extentCount = await operationalIssuesLayer.queryFeatureCount(extentQuery);
        visibleIssuesCount.innerHTML = extentCount;
    } catch (err) {
        console.warn("Dashboard telemetry delayed query response.", err);
    }
}

reactiveUtils.watch(
    () => mapView.stationary,
    async (isStationary) => {
        if (isStationary) {
            updateDashboardCounts();
        }
    }
);