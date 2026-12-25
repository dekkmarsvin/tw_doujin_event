import type { ReaderOverview } from "./reader-venue-overview";
import { points, roof } from "./zhengyan-overview";

// 北朝上，約 1 公尺一單位。園區建物、鋪面與步道依官方平面圖，道路與捷運依 OpenStreetMap。
// https://ssl.thcp.org.tw/rental · https://ssl.thcp.org.tw/traffic
// 街廓與幹道畫到框外，寬螢幕兩側與手機上下才不會留白。
export const hakka: ReaderOverview = {
  venueId: "taipei-hakka-cultural-center",
  viewBox: { width: 550, height: 370 },
  portrait: { x: 150, width: 366 },
  layers: {
    areas: [
      { id: "city", kind: "block", rect: { x: -400, y: -260, width: 1200, height: 900 } },
      { id: "riverside", kind: "park", points: points([-203, 135], [-78, 175], [60, 405], [203, 640], [40, 640], [0, 428], [-209, 269], [-400, 125]) },
      { id: "park", kind: "park", points: points([-45, 140], [130, 84], [205, 84], [289, 234], [131, 338], [121, 312], [93, 276], [49, 217], [23, 207], [-15, 192], [-45, 161]) },
      { id: "forecourt", kind: "plaza", points: points([145, 140], [175, 121], [189.5, 133], [210.5, 129], [275, 229], [275, 237], [223, 254], [204, 265.5], [169, 219], [143, 182], [157, 163]) },
    ],
    roads: [
      { id: "tingzhou-27", kind: "local", width: 5, points: points([296, 200], [328, 203], [388, 210], [428, 215], [446, 228]) },
      { id: "roosevelt-128", kind: "local", width: 5, points: points([252, 148], [301, 150], [364, 158], [394, 161], [428, 165], [455, 147], [480, 117]) },
      { id: "shida-130", kind: "local", width: 5, points: points([346, 45], [388, 78], [397, 90]) },
      { id: "jinjiang", kind: "local", width: 5, points: points([234, -39], [283, 3], [332, 46], [337, 56], [337, 85]) },
      { id: "roosevelt-84", kind: "local", width: 5, points: points([227, 73], [231, 63], [247, 46], [286, 5], [303, -13]) },
      { id: "jinmen-11", kind: "local", width: 5, points: points([10, -20], [54, 20], [105, 67], [107, 77]) },
      { id: "jinmen", kind: "local", width: 8, points: points([164, -185], [53, -69], [10, -20], [-26, 20], [-65, 61], [-130, 129]) },
      { id: "shuiyuan-35", kind: "local", width: 8, label: "水源路35巷", labelAt: { x: 214, y: 285 }, labelAngle: -33.5,
        points: points([289, 234], [131, 338], [76, 372]) },
      { id: "shuiyuan", kind: "local", width: 8, points: points([-49, 170], [-23, 216], [33, 311], [75, 383], [145, 503]) },
      { id: "tingzhou-2", kind: "local", width: 14, label: "汀州路二段", labelAt: { x: 166, y: 36 }, labelAngle: 42,
        points: points([211, 78], [193, 60], [164, 34], [100, -25], [20, -100], [-58, -172]) },
      { id: "xinhai-north", kind: "arterial", width: 18, points: points([403, 380], [411, 350], [455, 310], [526, 245], [589, 188], [725, 60]) },
      { id: "xinhai-south", kind: "arterial", width: 20, label: "辛亥路一段", labelAt: { x: 494, y: 340 }, labelAngle: -43.5,
        points: points([413, 392], [431, 393], [453, 379], [531, 305], [600, 240], [673, 173], [750, 100]) },
      { id: "shida", kind: "arterial", width: 26, label: "師大路", labelAt: { x: 74, y: 100 }, labelAngle: -16,
        points: points([-74, 135], [24, 115], [71, 101], [129, 84], [145, 79], [176, 77], [211, 78]) },
      { id: "shida-east", kind: "arterial", width: 18, label: "師大路", labelAt: { x: 340, y: 91 }, labelAngle: 5,
        points: points([211, 78], [243, 80.5], [298, 88], [337, 91], [389, 97], [405, 94.5], [419, 88], [430, 78], [433, 61]) },
      { id: "shida-north", kind: "local", width: 10, points: points([433, 61], [440, 40], [469, 8], [495, -41], [505, -99], [512, -180]) },
      { id: "tingzhou-3", kind: "arterial", width: 25, label: "汀州路三段", labelAt: { x: 310, y: 243 }, labelAngle: 60,
        points: points([211, 82], [231, 110], [259, 161], [280, 192], [296, 217.5], [325, 270], [355, 317], [375, 341], [413, 392], [455, 400], [528, 450], [662, 556]) },
      { id: "roosevelt", kind: "arterial", width: 40, label: "羅斯福路三段", labelAt: { x: 419, y: 30 }, labelAngle: 43.5,
        points: points([144, -253], [196, -173], [216, -150], [311, -59], [384, 12.5], [422, 48], [455, 77], [485, 106], [511, 133], [576, 199], [657, 288], [719, 354]) },
      { id: "riverside-expressway", kind: "elevated", width: 18, label: "水源快速道路", labelAt: { x: 18, y: 310 }, labelAngle: 60,
        points: points([-161, 136], [-96, 153], [-63, 170], [60, 382], [137, 516], [210, 640]) },

      { id: "lawn-loop", kind: "path", width: 5,
        points: points([144.5, 196], [133, 193.6], [112.5, 196], [95, 215], [88, 230], [99, 242], [117, 244], [127, 258], [134, 271], [151, 279], [166, 271], [171, 258], [165, 244], [153.6, 230], [152.5, 216.5], [144.5, 196]) },
      { id: "north-walk", kind: "path", width: 5, points: points([156, 148], [147, 170], [131, 176.5], [124, 188], [128, 194]) },
      { id: "south-walk", kind: "path", width: 5, points: points([182, 224.5], [202, 239], [204, 253], [227, 258], [252, 239], [271.5, 229]) },
      { id: "levee-walk", kind: "path", width: 6, points: points([149, 148], [137, 136], [120, 118], [114, 119], [58, 135], [31, 143], [0, 149], [-41, 161], [-94, 167]) },
    ],
    rail: [{
      id: "green", color: "green", points: points([136, -238], [204, -158], [289, -76], [383, 16], [448, 82], [500, 132], [537, 171], [612, 246], [729, 364]),
      stations: [{ id: "taipower", name: "捷運台電大樓站", code: "G08", color: "green", x: 478, y: 111, angle: 44, length: 116 }],
    }],
    landmarks: [
      { id: "park", kind: "label", x: 72, y: 172, label: "客家文化", subLabel: "主題公園" },
      { id: "lawn", kind: "label", x: 124, y: 226, label: "中央廣場" },
      { id: "levee", kind: "label", x: 34, y: 140, label: "← 跨堤平台" },
      { id: "theatre", kind: "label", x: 240, y: 221, label: "音樂", subLabel: "戲劇中心" },
      { id: "school", kind: "label", x: 262, y: 330, label: "螢橋國中" },
      // The official walking route from exit 5 crosses to the park here.
      { id: "underpass", kind: "exit", x: 228, y: 114, label: "人行地下道" },
      { id: "exit-5", kind: "exit", x: 437.5, y: 106, label: "5" },
      { id: "exit-4", kind: "exit", x: 406, y: 73.6, label: "4" },
      { id: "exit-3", kind: "exit", x: 460, y: 54, label: "3" },
    ],
  },
  buildings: [
    roof("fuel", "中油", points([251, 110], [254, 104], [289, 106], [262, 125])),
    roof("restaurant", "", points([144, 187], [151, 182], [167, 205], [158, 210])),
    roof("bamboo-stage", "", points([130.8, 250.4], [152.5, 242.4], [158.2, 252], [138.1, 266.2])),
    roof("theatre", "", points([235.8, 205.8], [253.2, 232.5], [227, 250.2], [208.1, 223.8])),
    {
      ...roof("hakka-center", "客家文化中心", points([195.9, 140.8], [223.1, 182.2], [187.1, 205.8], [159.9, 164.4])),
      venueSpaceId: "taipei-hakka-cultural-center-5f-exhibition-hall", kind: "hall",
    },
  ],
};
