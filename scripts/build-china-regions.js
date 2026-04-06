/**
 * 从 modood/pcas-code.json 生成省 -> 城市列表（供前端二级联动）。
 * 直辖市：省名 + 下属区/县名；其余省：地级行政区名称。
 *
 * 准备 china-pcas-raw.json：下载
 * https://cdn.jsdelivr.net/gh/modood/Administrative-divisions-of-China@master/dist/pcas-code.json
 * 保存为项目根目录 china-pcas-raw.json，再运行 npm run build:regions
 */
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const rawPath = path.join(root, "china-pcas-raw.json");
const outPath = path.join(root, "china-regions.json");

const MUNICIPALITIES = new Set(["北京市", "天津市", "上海市", "重庆市"]);

function collectDistricts(node, acc) {
  if (!node || !node.children) return;
  for (const ch of node.children) {
    if (ch.children && ch.children.length && ch.children[0].name && /街道|镇|乡/.test(ch.children[0].name)) {
      acc.push(ch.name);
    } else if (/区$|县$/.test(ch.name)) {
      acc.push(ch.name);
    }
  }
}

function citiesForProvince(p) {
  const name = p.name;
  const kids = p.children || [];
  if (MUNICIPALITIES.has(name)) {
    const list = [name];
    for (const k of kids) {
      if (k.name === "市辖区" || k.name === "县") {
        collectDistricts(k, list);
      }
    }
    return [...new Set(list)];
  }
  const cities = [];
  for (const k of kids) {
    cities.push(k.name);
  }
  return [...new Set(cities)].sort(function (a, b) {
    return a.localeCompare(b, "zh-Hans-CN");
  });
}

function main() {
  if (!fs.existsSync(rawPath)) {
    console.error("缺少 china-pcas-raw.json，请先从 modood 仓库下载 pcas-code.json 并重命名。");
    process.exit(1);
  }
  const raw = JSON.parse(fs.readFileSync(rawPath, "utf8"));
  const provinces = {};
  for (const p of raw) {
    provinces[p.name] = citiesForProvince(p);
  }
  const names = Object.keys(provinces).sort(function (a, b) {
    return a.localeCompare(b, "zh-Hans-CN");
  });
  const ordered = {};
  for (const n of names) ordered[n] = provinces[n];
  fs.writeFileSync(outPath, JSON.stringify(ordered), "utf8");
  console.log("written", outPath, Object.keys(ordered).length, "provinces");
}

main();
