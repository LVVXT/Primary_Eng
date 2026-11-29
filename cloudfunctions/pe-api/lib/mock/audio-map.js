/**
 * mock/audio-map.js —— 听力固定录音的云存储映射（自动生成，勿手改）
 *
 * 由 `node scripts/gen-audio-map.js` 依据 docs/audio 目录生成；
 * 录音由 `node scripts/record-listen.js` 录制，再上传到云存储同一路径。
 * 服务端 stripQuestions 用 fileID 代替 TTS 地址下发，客户端走 wx.cloud.downloadFile 播放；
 * 映射缺失（新题还没录）时自动回退 TTS，不影响可用性。
 */

const ENV_ID = "pri-eng1-d5gujvaghe0a24986";
const BUCKET = "7072-pri-eng1-d5gujvaghe0a24986-1523574091";
const CLOUD_DIR = "audio/listen";

const FILES = [
  "L001.mp3", "L002.mp3", "L003.mp3", "L004.mp3", "L005.mp3", "L006.mp3",
  "L007.mp3", "L008.mp3", "L009.mp3", "L010.mp3", "L011.mp3", "L012.mp3",
  "L013.mp3", "L014.mp3", "L015.mp3", "L016.mp3", "L017.mp3", "L018.mp3",
  "L019.mp3", "L020.mp3", "L021.mp3", "L022.mp3", "L023.mp3", "L024.mp3",
  "L025.mp3", "L026.mp3", "L027.mp3", "L028.mp3", "L029.mp3", "L030.mp3",
  "L031.mp3", "L032.mp3", "L033.mp3", "L034.mp3", "L035.mp3", "L036.mp3",
  "L037.mp3", "L038.mp3", "L039.mp3", "L040.mp3", "L041.mp3", "L042.mp3",
  "L043.mp3", "L044.mp3", "L045.mp3", "L046.mp3", "L047-1.mp3", "L047-2.mp3",
  "L047-3.mp3", "L047-all.mp3", "L048-1.mp3", "L048-2.mp3", "L048-all.mp3", "L049-1.mp3",
  "L049-2.mp3", "L049-all.mp3", "L050-1.mp3", "L050-2.mp3", "L050-3.mp3", "L050-all.mp3",
  "L051-1.mp3", "L051-2.mp3", "L051-all.mp3", "L052-1.mp3", "L052-2.mp3", "L052-3.mp3",
  "L052-all.mp3", "L053-1.mp3", "L053-2.mp3", "L053-all.mp3", "L054-1.mp3", "L054-2.mp3",
  "L054-all.mp3", "L055-1.mp3", "L055-2.mp3", "L055-all.mp3", "L056-1.mp3", "L056-2.mp3",
  "L056-3.mp3", "L056-all.mp3", "L057-1.mp3", "L057-2.mp3", "L057-all.mp3", "L058-1.mp3",
  "L058-2.mp3", "L058-all.mp3", "L059-1.mp3", "L059-2.mp3", "L059-3.mp3", "L059-all.mp3",
  "L060-1.mp3", "L060-2.mp3", "L060-all.mp3", "L061-1.mp3", "L061-2.mp3", "L061-3.mp3",
  "L061-all.mp3", "L062.mp3", "L063.mp3", "L064.mp3", "L065.mp3", "L066.mp3",
  "L067.mp3", "L068.mp3", "L069.mp3", "L070.mp3", "L071.mp3", "L072.mp3",
  "L073.mp3", "L074.mp3", "L075.mp3", "L076.mp3", "L077.mp3", "L078.mp3",
  "L079.mp3", "L080.mp3", "L081.mp3", "L082.mp3", "L083.mp3", "L084.mp3",
  "L085.mp3", "L086.mp3", "L087.mp3", "L088.mp3", "L089.mp3", "L090.mp3"
];

const MAP = {};
FILES.forEach((name) => {
  MAP[name] = 'cloud://' + ENV_ID + '.' + BUCKET + '/' + CLOUD_DIR + '/' + name;
});

/** 按文件名取 fileID；没有这段录音返回空串（调用方回退 TTS） */
function fileId(name) {
  return MAP[name] || '';
}

module.exports = { ENV_ID, BUCKET, CLOUD_DIR, FILES, MAP, fileId, count: FILES.length };
