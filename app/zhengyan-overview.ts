import type { ReaderOverview } from "./reader-venue-overview";
import type { OverviewBuilding, OverviewPoint } from "./venue-overview.mjs";

// 北朝上。臺北市 114 年地形圖及航測影像 N4050，爭艷館本館與外廊分開描繪。
// https://historygis.udd.gov.taipei/urban/ · https://www.expopark.taipei/FieldInfo_Detail.aspx?n=205&s=1
type XY = [number, number];
const points = (...pairs: XY[]) => pairs.map(([x, y]) => ({ x, y }));

function roof(id: string, label: string, points: OverviewPoint[]): OverviewBuilding {
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  const width = Math.max(...xs) - x, height = Math.max(...ys) - y;
  return {
    id, label, points, rect: { x, y, width, height },
    orientation: height > width ? "vertical" : "horizontal", roof: "flat", kind: "context",
  };
}

// 西側巷道在酒泉街與酒泉街 10 巷 27 弄換名。民族西路上兩個路口分處高架兩側。
const kulun: XY = [186.8, 7.5], jiuquan: XY = [170.7, 141.8], lane27: XY = [155, 226.8];
const lane31: XY = [140.2, 357], viaduct: XY = [157.7, 357.8], yumen: XY = [179.9, 358.2];
const turn: XY = [191, 272];

export const zhengyan: ReaderOverview = {
  venueId: "taipei-expo-park-zhengyan-hall",
  viewBox: { width: 544, height: 408 },
  portrait: { x: 54, width: 312 },
  scale: { x: 76, y: 60, metersPerUnit: 1.0825 },
  layers: {
    areas: [
      { id: "grounds", kind: "park", points: points([191, 0], [544, 0], [544, 41], [446, 362], yumen, [185, 227], [177, 176], [181, 132]) },
      { id: "forecourt", kind: "plaza", points: points([198, 89], [248, 106], [286, 115], [399, 96], [500, 109], [490, 139], [430, 149], [378, 167], [386, 290], [369, 332], [343, 345], [212, 345], [195, 330], [173, 330]) },
      { id: "entry", kind: "corridor", points: points([191, 119], [250, 109], [267, 145], [219, 166], [189, 166]) },
      { id: "campus", kind: "park", points: points([157, 360], [446, 362], [432, 408], [148, 408]) },
      { id: "east-block", kind: "block", points: points([544, 93], [544, 347], [473, 347]) },
      { id: "east-south", kind: "block", points: points([463, 376], [544, 376], [544, 408], [450, 408]) },
      { id: "east-court", kind: "courtyard", points: points([321, 181], [337, 180], [346, 184], [349, 194], [350, 273], [323, 262]) },
      { id: "greenway", kind: "park", points: points(kulun, [211, 12], [212, 118], [202, 188], [213, 213], [188, 357], [180, 408], [133, 408], lane31, lane27, jiuquan) },
      { id: "station-plaza", kind: "plaza", points: points([181, 129], [196, 16], [217, 18], [202, 109], [243, 102], [250, 140], [219, 180], [204, 198], [171, 195]) },
      { id: "station", kind: "block", points: points([193, 1], [208, 1], [192, 134], [177, 132]) },
      { id: "yumen-island", kind: "park", points: points([175, 212], [180, 205], [191, 205], [197, 214], [191, 256], [185, 244]) },
      { id: "west-edge", kind: "block", points: points([0, 0], [55, 0], [52, 4.5], [39.5, 88], [35, 146], [27, 355.5], [25, 408], [0, 408]) },
      { id: "west-north", kind: "block", points: points([52, 4.5], kulun, [179.5, 92], [88, 89], [39.5, 88]) },
      { id: "west-station", kind: "block", points: points([39.5, 88], [87, 89], [179.5, 92], jiuquan, [35, 146]) },
      { id: "jiu-west", kind: "block", points: points([35, 146], [126, 143], [126, 189], [33, 182]) },
      { id: "jiu-east", kind: "block", points: points([126, 143], jiuquan, [161.4, 190.7], [126, 189]) },
      { id: "west-mid", kind: "block", points: points([33, 182], [126, 189], [161.4, 190.7], lane27, [151.3, 263.7], [31, 261]) },
      { id: "west-191", kind: "block", points: points([31, 261], [151.3, 263.7], [146.7, 298.8], [30, 297]) },
      { id: "west-177", kind: "block", points: points([30, 297], [146.7, 298.8], lane31, [27, 355.5]) },
      { id: "west-south", kind: "block", points: points([27, 355.5], lane31, [134, 408], [25, 408]) },
    ],
    roads: [
      { id: "jiuquan-9", kind: "local", width: 8.5, label: "酒泉街9巷", labelAt: { x: 169.4, y: 70 }, labelAngle: -83,
        points: points(kulun, [187, 24], [179.5, 92], jiuquan) },
      { id: "jiuquan-10", kind: "local", width: 7.4, label: "酒泉街10巷", labelAt: { x: 151.8, y: 183 }, labelAngle: -80,
        points: points(jiuquan, [161.4, 190.7], lane27) },
      { id: "minzu-31", kind: "local", width: 7.4, label: "民族西路31巷", labelAt: { x: 135.9, y: 295 }, labelAngle: -83,
        points: points(lane27, [151.3, 263.7], [146.7, 298.8], lane31) },
      { id: "minzu-32", kind: "local", width: 7.4, label: "民族西路32巷", labelAt: { x: 100, y: 388 },
        points: points(lane31, [133.5, 408]) },
      { id: "jiuquan-10-27", kind: "local", width: 3.3, label: "酒泉街10巷27弄", labelAt: { x: 102.5, y: 218.5 }, labelAngle: 3.5,
        points: points([122, 222], [143, 224], lane27) },
      { id: "jiuquan-28", kind: "local", width: 3.8, points: points([126, 143], [126, 189]) },
      { id: "chengde-247", kind: "local", width: 5, points: points([39.5, 88], [87, 89], [179.5, 92]) },
      { id: "chengde-225", kind: "local", width: 5, points: points([33, 182], [89, 185], [126, 189], [161.4, 190.7]) },
      { id: "chengde-191", kind: "local", width: 5, points: points([31, 261], [151.3, 263.7]) },
      { id: "chengde-177", kind: "local", width: 5, points: points([30, 297], [146.7, 298.8]) },
      { id: "jiuquan", kind: "local", width: 10, label: "酒泉街", labelAt: { x: 86, y: 144.5 }, labelAngle: -2,
        points: points([0, 147], [35, 146], [126, 143], jiuquan) },
      { id: "kulun", kind: "arterial", width: 13, label: "庫倫街", labelAt: { x: 104, y: 13 }, labelAngle: 1.4,
        points: points([0, 2], [52, 4.5], kulun, [218, 10]) },
      { id: "chengde", kind: "arterial", width: 25, label: "承德路三段", labelAt: { x: 31, y: 238 }, labelAngle: -88.5,
        points: points([53, 0], [52, 4.5], [45, 40], [39.5, 88], [35, 146], [33, 182], [31, 261], [30, 297], [27, 355.5], [26, 408]) },

      // 站前廣場只畫步道，南側玉門街公車道折返民族西路。
      { id: "yumen-north", kind: "local", width: 10, points: points([220, 0], [218, 10]) },
      { id: "north-loop", kind: "path", width: 5,
        points: points([218, 10], [227, 5], [243, 1], [259, 1], [272, 10], [281, 23], [285, 39], [284, 49], [275, 58], [265, 62], [253, 61], [239, 55], [227, 42], [220, 27], [218, 10]) },
      { id: "station-walk", kind: "path", width: 5,
        points: points([206, 23], [199, 75], [190, 119], [185, 139], [179, 175], [176, 191]) },
      { id: "plaza-walk", kind: "path", width: 5, points: points(jiuquan, [185, 139], [223, 140], [253, 138]) },
      { id: "garden-walk", kind: "path", width: 5,
        points: points([204, 123], [256, 99], [284, 82], [309, 52], [331, 43], [363, 35], [394, 35], [415, 15], [425, 0]) },
      { id: "plaza-path", kind: "path", width: 6, points: points([348, 99], [409, 88], [440, 65], [476, 47], [501, 45]) },
      { id: "link", kind: "path", width: 5, points: points([405, 141], [466, 133], [501, 140], [527, 142]) },
      { id: "yumen-turn", kind: "local", width: 7, label: "公車迴轉道", labelAt: { x: 211, y: 231 }, labelAngle: -84,
        points: points(turn, [189, 255], [183, 235], [175, 221], [172, 214], [172, 209], [175, 203], [179, 200], [183.6, 197.2], [190, 197], [196, 199], [201, 203], [203, 209], [203, 216], [199, 248], [196, 262], turn) },
      { id: "yumen-south", kind: "arterial", width: 13, label: "玉門街", labelAt: { x: 199.6, y: 308 }, labelAngle: -83,
        points: points(turn, [191, 292.3], [184, 332], yumen) },
      { id: "fushun-41", kind: "local", width: 8, label: "撫順街41巷", labelAt: { x: 208, y: 388 },
        points: points(yumen, [172, 408]) },
      { id: "minzu-west", kind: "arterial", width: 19, label: "民族西路", labelAt: { x: 302, y: 360.4 }, labelAngle: 1,
        points: points([0, 355], [27, 355.5], lane31, viaduct, yumen, [446, 363]) },
      { id: "minzu-east", kind: "arterial", width: 19, label: "民族東路", labelAt: { x: 504, y: 364 }, labelAngle: 1,
        points: points([446, 363], [544, 365]) },
      { id: "zhongshan", kind: "arterial", width: 24, label: "中山北路三段", labelAt: { x: 482, y: 251 }, labelAngle: -73,
        points: points([544, 37], [519, 131], [483, 247], [448, 362], [435, 408]) },
    ],
    rail: [{
      id: "red", color: "red", points: points([204, 0], [195, 64], [184, 135], [175, 207], [167, 270], viaduct, [151, 408]),
      stations: [{ id: "yuanshan", name: "捷運圓山站", code: "R14", color: "red", x: 193, y: 74 }],
    }],
    landmarks: [
      { id: "park", kind: "label", x: 249, y: 40, label: "花博公園圓山園區" },
      { id: "garden", kind: "label", x: 328, y: 87, label: "花海廣場" },
      { id: "entry", kind: "label", x: 264, y: 114, label: "入口廣場" },
      { id: "station-exit", kind: "exit", x: 206, y: 123, label: "1 號出口" },
      { id: "family", kind: "label", x: 247, y: 172, label: "中山親子館" },
      { id: "maji", kind: "label", x: 316, y: 172, label: "MAJI 集食行樂" },
      { id: "courtyard", kind: "label", x: 338, y: 232, label: "中庭", subLabel: "廣場" },
      { id: "music", kind: "label", x: 403, y: 209, label: "音樂庭園" },
    ],
  },
  buildings: [
    roof("gallery", "長廊廣場", points([249, 122], [354, 123], [362, 131], [355, 146], [341, 152], [272, 153], [259, 143])),
    roof("north-arc", "", points([221.3, 200.6], [224.8, 184.9], [231.2, 176], [245.9, 166.4], [257.9, 163.3], [328.5, 159.8], [323.9, 185.1], [253.6, 188.4], [244.7, 190.5], [239.9, 198.8])),
    roof("west-arc", "", points([221.5, 202.2], [247.7, 200.2], [251.2, 299.1], [223.9, 302.2])),
    roof("south-arc", "", points([223.9, 302.7], [250.2, 300.9], [255.5, 308.5], [261.7, 310.1], [333, 308], [340.3, 333.4], [265.4, 336.4], [249.8, 332.9], [238.3, 324.8], [229.1, 313.9])),
    roof("east-arc", "", points([328.4, 159.8], [342.6, 161.3], [356.8, 167.1], [364.9, 176.6], [369.6, 187.5], [375.1, 297.6], [373.1, 310.6], [367.2, 321], [355.1, 329.1], [340.3, 333.4], [333, 308], [346.5, 307.3], [350, 301.9], [345, 193.8], [342.7, 186.7], [337, 182.3], [323.6, 182.4])),
    roof("stage", "", points([395.7, 168.4], [409.2, 168.4], [410.6, 190.5], [396.2, 190.8])),
    roof("fashion-pavilion", "流行館", points([429.2, 161], [431.3, 156], [437.6, 153], [463.2, 151.9], [445.2, 218.7], [440.8, 227.1], [431.2, 231.1])),
    roof("south-east", "", points([378, 259.6], [395.9, 256], [418.5, 246.9], [400.3, 264.1], [404, 284.9], [419.1, 289.7], [407.8, 311], [379.4, 299.7])),
    roof("south-campus", "大同大學", points([252, 375], [346, 376], [346, 402], [251, 400])),
    {
      id: "expo-main", label: "爭艷館", venueSpaceId: "zhengyan-exhibition-area",
      kind: "hall", roof: "flat", orientation: "vertical",
      rect: { x: 257, y: 193, width: 64, height: 110 },
    },
  ],
};
