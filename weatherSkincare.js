/**
 * 护肤 × 天气：意图识别 + Open-Meteo（无 API Key）
 */

const GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";

const WMO_DESC = {
  0: "晴",
  1: "大都晴朗",
  2: "局部多云",
  3: "多云",
  45: "雾",
  48: "雾凇",
  51: "小毛毛雨",
  53: "毛毛雨",
  55: "大毛毛雨",
  61: "小雨",
  63: "中雨",
  65: "大雨",
  71: "小雪",
  73: "中雪",
  75: "大雪",
  80: "阵雨",
  81: "强阵雨",
  82: "暴雨",
  95: "雷暴",
  96: "雷暴伴冰雹",
  99: "强雷暴伴冰雹",
};

function wmoLabel(code) {
  if (code == null || Number.isNaN(Number(code))) return "—";
  return WMO_DESC[Number(code)] || "变化天气";
}

function isSkincareWeatherIntent(message) {
  const m = (message || "").trim();
  if (!m) return false;

  const hasWeather =
    /天气|气候|换季|刮风|风大|紫外线|\bUV\b|晒伤|降温|升温|雾霾|下雨|寒潮|闷热|干燥|湿度|北风|南风|空气湿度|很干|发干|缺水|干裂|紧绷/.test(
      m
    );
  const hasSkincare =
    /护肤|皮肤|脸部|面部|脸上|脸颊|肌肤|额头|下巴|鼻翼|保湿|清洁|洁面|面霜|精华|乳液|防晒|油皮|干皮|混合皮|敏感|起皮|脱皮|刺痛|泛红|痘痘|粉刺/.test(
      m
    );
  const hasGenericHelp = /怎么办|如何|怎样|该注意|要注意|有影响|适合|该用|用什么/.test(m);

  return hasWeather && (hasSkincare || hasGenericHelp);
}

/** 广义护肤咨询：用户选了城市后，可结合当地温湿度给针对性建议 */
function isSkincareConsultMessage(message) {
  const m = (message || "").trim();
  if (!m) return false;
  return (
    /护肤|皮肤|脸部|面部|脸上|脸颊|两颊|额头|下巴|鼻翼|全脸|肌肤|肤质|面霜|精华|水乳|乳液|防晒|洁面|洗面奶|清洁|卸妆|保湿|补水|控油|祛痘|痘痘|痤疮|粉刺|黑头|毛孔|闭口|敏感|泛红|过敏|干燥|起皮|脱皮|刺痛|干皮|油皮|混合皮|混合肌|护肤步骤|早C晚A|早c晚a|美白|抗衰|抗皱|眼霜|颈霜|面膜|身体乳|护手霜|刷酸|A醇|视黄醇|烟酰胺|水杨酸|壬二酸|成分|routine/i.test(
      m
    ) ||
    /很干|发干|紧绷|缺水|出油|泛油|暗沉|发黄|晒伤|晒后|搓泥|刺痛|发红|干痒/.test(m)
  );
}

function isValidCoord(lat, lon) {
  const la = Number(lat);
  const lo = Number(lon);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return false;
  if (la < -90 || la > 90 || lo < -180 || lo > 180) return false;
  return true;
}

/** 将下拉中的省名与 Open-Meteo 返回的 admin1 对齐（如 广西壮族自治区 ↔ 广西） */
function provinceMatchesAdmin1(admin1, provinceHint) {
  if (!provinceHint || !String(provinceHint).trim()) return true;
  const a = (admin1 || "").trim();
  if (!a) return false;
  const ph = String(provinceHint).trim();
  const tokens = new Set([ph]);
  const stripped = ph
    .replace(/壮族自治区|回族自治区|维吾尔自治区|自治区$/g, "")
    .replace(/省$|市$/g, "");
  if (stripped && stripped !== ph) tokens.add(stripped);
  if (ph.length >= 2) tokens.add(ph.slice(0, 2));
  for (const t of tokens) {
    if (!t) continue;
    if (a === t || a.includes(t) || t.includes(a)) return true;
  }
  return false;
}

function pickGeocodeResult(results, provinceHint) {
  if (!results || !results.length) return null;
  let list = results.filter(
    (x) => typeof x.latitude === "number" && typeof x.longitude === "number"
  );
  if (provinceHint && list.length) {
    const filtered = list.filter((x) => provinceMatchesAdmin1(x.admin1, provinceHint));
    if (filtered.length) list = filtered;
  }
  const prefs = ["PPLC", "PPLA", "PPLA2", "PPLA3", "PPL", "PPLX"];
  const ranked = list
    .map((x) => {
      const pop = typeof x.population === "number" ? x.population : 0;
      const fi = prefs.indexOf(x.feature_code);
      const prefRank = fi === -1 ? 99 : fi;
      return { x, pop, prefRank };
    })
    .sort((a, b) => a.prefRank - b.prefRank || b.pop - a.pop);
  return ranked[0]?.x || null;
}

/** 环境变量 DEFAULT_CITY 为直辖市/省级简名时，用于地理编码纠偏（避免「北京」搜到外地同名点） */
function municipalityProvinceHintForGeocode(cityName) {
  const raw = (cityName || "").trim();
  if (!raw) return "";
  const core = raw.replace(/市$/u, "");
  const map = {
    北京: "北京市",
    上海: "上海市",
    天津: "天津市",
    重庆: "重庆市",
  };
  return map[core] || "";
}

/**
 * @param {string} name 市/区县名
 * @param {string} [provinceHint] 前端选的完整省名，用于在多国结果中锁定 correct admin1
 */
async function geocodeCityName(name, provinceHint) {
  const q = (name || "").trim();
  if (!q) return null;
  const tryQueries = [q, q.endsWith("市") ? q : q + "市"].filter(
    (v, i, a) => a.indexOf(v) === i
  );

  for (const query of tryQueries) {
    try {
      const url =
        GEOCODE_URL +
        "?name=" +
        encodeURIComponent(query) +
        "&count=12&language=zh&countryCode=CN";
      const res = await fetch(url, { headers: { Accept: "application/json" } });
      if (!res.ok) continue;
      const data = await res.json().catch(() => null);
      const r = pickGeocodeResult(data?.results, provinceHint);
      if (r) {
        const label = [r.name, r.admin1].filter(Boolean).join(" · ") || query;
        return {
          latitude: r.latitude,
          longitude: r.longitude,
          label,
        };
      }
    } catch {
      continue;
    }
  }
  return null;
}

async function fetchCurrentWeather(latitude, longitude) {
  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current:
      "temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,uv_index,is_day",
    timezone: "auto",
  });
  let res;
  try {
    res = await fetch(FORECAST_URL + "?" + params.toString(), {
      headers: { Accept: "application/json" },
    });
  } catch {
    return null;
  }
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  const cur = data?.current;
  const units = data?.current_units || {};
  if (!cur) return null;

  const temp = cur.temperature_2m;
  const rh = cur.relative_humidity_2m;
  const code = cur.weather_code;
  const wind = cur.wind_speed_10m;
  const uv = cur.uv_index;
  const tUnit = units.temperature_2m || "°C";
  const wUnit = units.wind_speed_10m || "km/h";

  const lines = [
    `气温约 ${temp != null ? temp + tUnit : "—"}`,
    `相对湿度约 ${rh != null ? rh + "%" : "—"}`,
    `天气概况：${wmoLabel(code)}`,
    wind != null ? `10m 风速约 ${wind}${wUnit}` : null,
    uv != null ? `紫外线指数约 ${uv}` : null,
  ].filter(Boolean);

  return lines.join("；");
}

/**
 * @param {string} message
 * @param {{ latitude?: number, longitude?: number, city?: string, province?: string, defaultCity: string, defaultProvince?: string, useDefaultLocation?: boolean }} opts
 * @returns {Promise<{ weatherBlock: string | null, locationNote: string }>}
 */
async function getWeatherContextForChat(message, opts) {
  const provinceInput = (opts.province || "").trim();
  const cityInput = (opts.city || "").trim();
  const hasUserLocation =
    Boolean(cityInput) ||
    isValidCoord(opts.latitude, opts.longitude) ||
    Boolean(opts.useDefaultLocation);
  const needWeather =
    isSkincareWeatherIntent(message) || (hasUserLocation && isSkincareConsultMessage(message));

  if (!needWeather) {
    return { weatherBlock: null, locationNote: "" };
  }

  const defaultCity = (opts.defaultCity || "北京").trim() || "北京";
  let lat = opts.latitude;
  let lon = opts.longitude;
  let locationNote = "";

  if (isValidCoord(lat, lon)) {
    locationNote = "用户位置（浏览器经纬度）";
  } else {
    const manualCity = cityInput;
    if (manualCity) {
      const g = await geocodeCityName(manualCity, provinceInput || undefined);
      if (g) {
        lat = g.latitude;
        lon = g.longitude;
        locationNote = provinceInput
          ? `用户所选：${provinceInput} · ${manualCity}；地理编码：${g.label}`
          : `用户所选城市：${g.label}`;
      } else {
        locationNote = `所选「${provinceInput ? provinceInput + " · " : ""}${manualCity}」解析失败，已改用默认城市`;
      }
    }
    if (!isValidCoord(lat, lon)) {
      const defaultProvHint =
        (opts.defaultProvince || "").trim() ||
        municipalityProvinceHintForGeocode(defaultCity) ||
        undefined;
      const g2 = await geocodeCityName(defaultCity, defaultProvHint);
      if (g2) {
        lat = g2.latitude;
        lon = g2.longitude;
        if (!locationNote) {
          locationNote = `默认城市：${g2.label}`;
        } else {
          locationNote += `；默认：${g2.label}`;
        }
      }
    }
  }

  if (!isValidCoord(lat, lon)) {
    return {
      weatherBlock: null,
      locationNote: "无法解析位置，未附加天气数据",
    };
  }

  try {
    const summary = await fetchCurrentWeather(lat, lon);
    if (!summary) {
      return {
        weatherBlock: null,
        locationNote: locationNote || "天气接口暂不可用",
      };
    }
    const userRegionLine =
      provinceInput && cityInput
        ? `【用户所选地区】${provinceInput} · ${cityInput}。下列气温和湿度对应该地区，回答中须以此为准，勿说成其他城市。\n`
        : cityInput
          ? `【用户所选城市】${cityInput}。下列天气对应该市，回答勿偏离。\n`
          : opts.useDefaultLocation
            ? `【用户所选定位】应用默认城市「${defaultCity}」。下列天气按该城市坐标，回答须与「${defaultCity}」一致，勿说成其他城市。\n`
            : "";
    const block =
      `【当地天气参考（Open-Meteo 实时近似值，仅供参考）】\n` +
      userRegionLine +
      `${locationNote ? "位置说明：" + locationNote + "\n" : ""}` +
      `${summary}\n` +
      `【作答要求】请直接针对用户问题里的具体情况作答，不要空泛套话。必须至少引用本条天气数据中的湿度、气温、紫外线或风速之一，说明其与用户描述的皮肤状况或护理步骤如何相关，并给出可执行的一条以上建议（科普层面，勿替代医疗诊断）。`;
    return { weatherBlock: block, locationNote };
  } catch {
    return {
      weatherBlock: null,
      locationNote: (locationNote || "") + "（天气获取失败）",
    };
  }
}

module.exports = {
  isSkincareWeatherIntent,
  isSkincareConsultMessage,
  isValidCoord,
  geocodeCityName,
  getWeatherContextForChat,
  municipalityProvinceHintForGeocode,
};
