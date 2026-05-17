const map = L.map('map').setView([20, 0], 2);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap contributors'
}).addTo(map);

let markers = [];
let selectedActivity = null;

// ─── Tab switching ───────────────────────────────────────────
function switchTab(tab) {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    document.getElementById('tab-' + tab).classList.add('active');
    event.target.classList.add('active');
    if (tab === 'aqi') setTimeout(() => map.invalidateSize(), 100);
}

// ─── Activity selection ──────────────────────────────────────
function selectActivity(el, name) {
    document.querySelectorAll('.activity-option').forEach(o => o.classList.remove('selected'));
    el.classList.add('selected');
    selectedActivity = name;
}

// ─── AQI level from PM2.5 value ─────────────────────────────
function getAQILevel(value) {
    if (value === null || value === undefined || isNaN(value)) return { label: "No Data", cls: "moderate", score: 2 };
    if (value <= 12)  return { label: "Good",                    cls: "good",          score: 1 };
    if (value <= 35)  return { label: "Moderate",                cls: "moderate",      score: 2 };
    if (value <= 55)  return { label: "Unhealthy for Sensitive", cls: "sensitive",     score: 3 };
    if (value <= 150) return { label: "Unhealthy",               cls: "unhealthy",     score: 4 };
    if (value <= 250) return { label: "Very Unhealthy",          cls: "very-unhealthy",score: 5 };
    return                   { label: "Hazardous",               cls: "hazardous",     score: 6 };
}

// ─── Activity recommendation logic ───────────────────────────
function getActivityRecommendation(activity, level, isSensitive) {
    const score = level.score;
    const effectiveScore = isSensitive ? score + 1 : score;

    const activities = {
        "Walking":        { intensity: "low",    safe: 4, sensitive: 2 },
        "Running":        { intensity: "high",   safe: 2, sensitive: 1 },
        "Cycling":        { intensity: "high",   safe: 2, sensitive: 1 },
        "Outdoor Yoga":   { intensity: "medium", safe: 3, sensitive: 2 },
        "Hiking":         { intensity: "high",   safe: 2, sensitive: 1 },
        "Playing Sports": { intensity: "high",   safe: 2, sensitive: 1 },
    };

    const act = activities[activity] || { intensity: "medium", safe: 3, sensitive: 2 };
    const safeThreshold = isSensitive ? act.sensitive : act.safe;

    let recommendation, icon, cardClass, tips;

    if (score === 1) {
        recommendation = `✅ Great conditions for ${activity}!`;
        icon = "✅";
        cardClass = "rec-good";
        tips = [
            "Air quality is excellent — enjoy your activity freely.",
            "Stay hydrated, especially during intense exercise.",
            "Best time: any time of day is suitable."
        ];
    } else if (score === 2 && act.intensity !== "high") {
        recommendation = `✅ Conditions are acceptable for ${activity}.`;
        icon = "✅";
        cardClass = "rec-good";
        tips = [
            "Air quality is moderate — generally safe for most people.",
            "Unusually sensitive individuals should consider limiting prolonged outdoor exertion.",
            "Best time: early morning (6–9 AM) tends to have lower pollution."
        ];
    } else if (effectiveScore <= safeThreshold) {
        recommendation = `⚠️ Proceed with caution for ${activity}.`;
        icon = "⚠️";
        cardClass = "rec-warn";
        tips = [
            "Air quality may cause issues for sensitive groups.",
            "Keep activity duration short — under 30 minutes recommended.",
            "Best time: early morning before traffic builds up.",
            "Avoid busy roads and high-traffic areas.",
            "Take breaks and monitor how you feel."
        ];
    } else {
        recommendation = `❌ Not recommended: ${activity} should be avoided today.`;
        icon = "❌";
        cardClass = "rec-bad";
        tips = [
            "Air quality is too poor for outdoor activities.",
            "Consider indoor alternatives (treadmill, indoor gym, yoga at home).",
            "If you must go out, keep it very brief and wear a mask (N95/KN95).",
            "Check again tomorrow — conditions may improve.",
            isSensitive ? "Given your health profile, extra caution is strongly advised." : "Vulnerable groups (elderly, children, asthmatic) should stay indoors."
        ];
    }

    return { recommendation, icon, cardClass, tips };
}

// ─── Marker helpers ──────────────────────────────────────────
function getMarkerColor(cls) {
    const colors = {
        "good": "#00b050", "moderate": "#ffbf00", "sensitive": "#ff7e00",
        "unhealthy": "#ff0000", "very-unhealthy": "#7d0067", "hazardous": "#7e0023"
    };
    return colors[cls] || "#888888";
}

function makeColoredIcon(cls) {
    const color = getMarkerColor(cls);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 36" width="24" height="36">
        <path d="M12 0C5.37 0 0 5.37 0 12c0 9 12 24 12 24s12-15 12-24C24 5.37 18.63 0 12 0z" fill="${color}"/>
        <circle cx="12" cy="12" r="5" fill="white"/>
    </svg>`;
    return L.divIcon({ html: svg, className: '', iconSize: [24, 36], iconAnchor: [12, 36], popupAnchor: [0, -36] });
}

// ─── Fetch AQI data ──────────────────────────────────────────
async function fetchAQI(city) {
    const response = await fetch(`/api/aqi?city=${encodeURIComponent(city)}`);
    const data = await response.json();
    if (!response.ok || data.error) throw new Error(data.error || "City not found");
    if (!data.results || data.results.length === 0) throw new Error("No AQI data found for this city");
    return data;
}

function getBestPM25(data) {
    for (const location of data.results) {
        if (!location.sensors) continue;
        const pm25 = location.sensors.find(s => s.parameter?.name === "pm25" && s.lastValue != null);
        const any  = location.sensors.find(s => s.lastValue != null);
        const best = pm25 || any;
        if (best) return best.lastValue;
    }
    return null;
}

// ─── Main AQI tab function ───────────────────────────────────
async function getAQI() {
    const city = document.getElementById("city").value.trim();
    if (!city) {
        document.getElementById("result").innerHTML = `<p class="status-msg">⚠️ Please enter a city name.</p>`;
        return;
    }
    document.getElementById("result").innerHTML = `<p class="status-msg">⏳ Fetching air quality data...</p>`;
    try {
        const data = await fetchAQI(city);
        markers.forEach(m => map.removeLayer(m));
        markers = [];
        let resultHTML = `<h3>📍 Results for: ${city}</h3>`;

        data.results.forEach(location => {
            if (!location.coordinates || location.coordinates.latitude == null) return;
            const lat  = location.coordinates.latitude;
            const lon  = location.coordinates.longitude;
            const name = location.name || "Unknown Station";
            let sensorInfo = "No sensor readings available";
            let firstValue = null;

            if (location.sensors && location.sensors.length > 0) {
                sensorInfo = location.sensors
                    .map(s => {
                        const val       = s.lastValue != null ? Number(s.lastValue).toFixed(2) : "N/A";
                        const paramName = s.parameter?.displayName || s.parameter?.name || "?";
                        const units     = s.parameter?.units || "";
                        return `${paramName}: <strong>${val}</strong> ${units}`;
                    }).join(" &nbsp;|&nbsp; ");

                const pm25   = location.sensors.find(s => s.parameter?.name === "pm25" && s.lastValue != null);
                const any    = location.sensors.find(s => s.lastValue != null);
                const best   = pm25 || any;
                if (best) firstValue = best.lastValue;
            }

            const level  = getAQILevel(firstValue);
            const icon   = makeColoredIcon(level.cls);
            const marker = L.marker([lat, lon], { icon }).addTo(map)
                .bindPopup(`<strong>${name}</strong><br><span class="popup-${level.cls}">${level.label}</span><br><small>${sensorInfo.replace(/<[^>]+>/g, '')}</small>`);
            markers.push(marker);

            resultHTML += `
                <div class="station-card ${level.cls}">
                    <div>
                        <div class="station-name">📡 ${name}</div>
                        <div class="station-sensors">${sensorInfo}</div>
                    </div>
                    <span class="aqi-badge ${level.cls}">${level.label}</span>
                </div>`;
        });

        document.getElementById("result").innerHTML = resultHTML;
        const first = data.results.find(r => r.coordinates?.latitude != null);
        if (first) map.setView([first.coordinates.latitude, first.coordinates.longitude], 10);

    } catch (err) {
        document.getElementById("result").innerHTML = `<p class="status-msg">❌ ${err.message}</p>`;
    }
}

// ─── Activity Advisor function ───────────────────────────────
async function checkActivity() {
    const city = document.getElementById("act-city").value.trim();
    if (!city) {
        document.getElementById("activity-result").innerHTML = `<p class="status-msg">⚠️ Please enter your city.</p>`;
        return;
    }
    if (!selectedActivity) {
        document.getElementById("activity-result").innerHTML = `<p class="status-msg">⚠️ Please select an activity.</p>`;
        return;
    }

    document.getElementById("activity-result").innerHTML = `<p class="status-msg">⏳ Checking air quality for ${city}...</p>`;

    const isSensitive = document.getElementById("h-asthma").checked ||
                        document.getElementById("h-elderly").checked ||
                        document.getElementById("h-child").checked  ||
                        document.getElementById("h-heart").checked;

    try {
        const data      = await fetchAQI(city);
        const pm25Val   = getBestPM25(data);
        const level     = getAQILevel(pm25Val);
        const rec       = getActivityRecommendation(selectedActivity, level, isSensitive);
        const now       = new Date();
        const timeStr   = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        const sensitiveNote = isSensitive
            ? `<div class="sensitive-note">⚠️ Sensitive health profile detected — recommendations are more conservative.</div>`
            : '';

        document.getElementById("activity-result").innerHTML = `
            <div class="rec-card ${rec.cardClass}">
                <div class="rec-header">
                    <span class="rec-icon">${rec.icon}</span>
                    <div>
                        <div class="rec-title">${rec.recommendation}</div>
                        <div class="rec-meta">📍 ${city} &nbsp;|&nbsp; 🕐 Checked at ${timeStr} &nbsp;|&nbsp; 
                            PM2.5: <strong>${pm25Val != null ? Number(pm25Val).toFixed(1) + ' µg/m³' : 'N/A'}</strong> &nbsp;|&nbsp;
                            <span class="aqi-badge ${level.cls}" style="font-size:0.75rem;padding:2px 8px;">${level.label}</span>
                        </div>
                    </div>
                </div>
                ${sensitiveNote}
                <ul class="rec-tips">
                    ${rec.tips.map(t => `<li>${t}</li>`).join('')}
                </ul>
                <div class="activity-alternatives">
                    <strong>🌤️ Best times to go out in ${city}:</strong>
                    <div class="time-slots">
                        <div class="time-slot good-slot">🌅 Early Morning<br><small>5 AM – 8 AM</small></div>
                        <div class="time-slot ${level.score <= 2 ? 'good-slot' : 'bad-slot'}">🌞 Midday<br><small>11 AM – 2 PM</small></div>
                        <div class="time-slot ${level.score <= 3 ? 'good-slot' : 'bad-slot'}">🌆 Evening<br><small>5 PM – 7 PM</small></div>
                        <div class="time-slot bad-slot">🌙 Night<br><small>After 9 PM</small></div>
                    </div>
                </div>
            </div>`;
    } catch (err) {
        document.getElementById("activity-result").innerHTML = `<p class="status-msg">❌ ${err.message}</p>`;
    }
}