const express = require("express");
const axios = require("axios");
const path = require("path");
const app = express();
const PORT = 3000;

app.use(express.static("public"));

const OAQ_HEADERS = { "X-API-Key": "53dad896b9b87c122cfda7018269e993b91ad13ca5daf9b9e48ca563c44fad8e" };

app.get("/api/aqi", async (req, res) => {
    const city = req.query.city || "London";
    try {
        const geoResponse = await axios.get(
            `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(city)}&format=json&limit=1`,
            { headers: { "User-Agent": "ozone-app" } }
        );
        if (!geoResponse.data || geoResponse.data.length === 0) {
            return res.status(404).json({ error: "City not found" });
        }
        const { lat, lon } = geoResponse.data[0];

        const locResponse = await axios.get(
            `https://api.openaq.org/v3/locations?coordinates=${lat},${lon}&radius=25000&limit=5`,
            { headers: OAQ_HEADERS }
        );
        if (!locResponse.data?.results?.length) {
            return res.status(404).json({ error: "No AQI data found for this city" });
        }

        const locations = locResponse.data.results;
        const enriched = await Promise.all(locations.map(async (location) => {
            try {
                const measResponse = await axios.get(
                    `https://api.openaq.org/v3/locations/${location.id}/latest`,
                    { headers: OAQ_HEADERS }
                );
                const measurements = measResponse.data?.results || [];
                const sensorsWithValues = (location.sensors || []).map(sensor => {
                    const match = measurements.find(m => m.sensorsId === sensor.id);
                    return {
                        ...sensor,
                        lastValue: match ? match.value : null,
                        lastUpdated: match ? match.datetime?.local : null
                    };
                });
                return { ...location, sensors: sensorsWithValues };
            } catch (e) {
                return location;
            }
        }));

        res.json({ ...locResponse.data, results: enriched });
    } catch (error) {
        console.error("API error:", error.message);
        res.status(500).json({ error: "Error fetching AQI data", details: error.message });
    }
});

app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
});