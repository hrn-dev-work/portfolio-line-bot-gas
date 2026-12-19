/* global parseSettings, parseMenu, parseFaq, parseReservations, buildReply, isDuplicateEvent, buildReservationRow, DEFAULT_SETTINGS, SAMPLE_MENU, SAMPLE_FAQ -- Logic.gs と SampleData.gs で定義（GASではファイルをまたいで共有される） */

/**
 * LINE・スプレッドシート・キャッシュとつなぐ部分。
 * 返事の組み立ては Logic.gs に置き、ここでは「受け取る → 組み立てを呼ぶ → 返す・記録する」だけにする。
 * 返事は Reply API（応答メッセージ。無料の通数に数えない）だけを使い、プッシュ送信はしない。
 */

var REPLY_URL = 'https://api.line.me/v2/bot/message/reply';
var TOKEN_PROPERTY = 'LINE_CHANNEL_ACCESS_TOKEN';
var BOT_USER_ID_PROPERTY = 'LINE_BOT_USER_ID'; // 任意。入れておくと、別のボット宛てのリクエストを無視する
var SPREADSHEET_ID_PROPERTY = 'SPREADSHEET_ID';
var STATE_SECONDS = 30 * 60; // 予約の途中の状態は30分で消える
var EVENT_SECONDS = 6 * 60 * 60; // 受け取ったイベントIDを6時間覚えておく（二重受信の防止）
var SHEET = {
  settings: '設定',
  menu: 'メニュー',
  faq: 'FAQ',
  reservations: '予約',
  inquiries: '要対応',
};
var RESERVATION_HEADER = ['受付日時', '予約番号', '予約日', '時間', '人数', '状態'];
var INQUIRY_HEADER = ['受信日時', '内容（電話番号・メールは伏せ字）', '対応'];

// ---------- LINEからの受信（Webアプリ） ----------

/**
 * LINEのWebhookの受け口。何があっても 200（OK）を返す（エラーを返すとLINEが送り直してくるため）。
 * 注意：Apps Script の Webアプリでは、リクエストのヘッダー（x-line-signature）が読めないため、
 * 署名の検証ができない。そのかわり、宛先のボット（destination）を確かめ、WebアプリのURLを秘密にする。
 */
function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    var props = PropertiesService.getScriptProperties();
    var botUserId = props.getProperty(BOT_USER_ID_PROPERTY);
    if (botUserId && body.destination !== botUserId) return ok_();

    (body.events || []).forEach(function (event) {
      try {
        handleEvent_(event, props.getProperty(TOKEN_PROPERTY));
      } catch (err) {
        console.error('イベントの処理に失敗しました：' + (err && err.message));
      }
    });
  } catch (err) {
    console.error('Webhookを読めませんでした：' + (err && err.message));
  }
  return ok_();
}

function handleEvent_(event, token) {
  var cache = CacheService.getScriptCache();
  var eventKey = 'event:' + event.webhookEventId;
  if (
    event.webhookEventId &&
    isDuplicateEvent(event, cache.get(eventKey) ? [event.webhookEventId] : [])
  ) {
    return;
  }
  if (event.webhookEventId) cache.put(eventKey, '1', EVENT_SECONDS);

  var ss = openSpreadsheet_();
  var stateKey = event.source && event.source.userId ? 'state:' + hash_(event.source.userId) : null;
  var stateText = stateKey ? cache.get(stateKey) : null;
  var ctx = {
    settings: parseSettings(readRows_(ss, SHEET.settings)),
    menu: parseMenu(readRows_(ss, SHEET.menu)),
    faqs: parseFaq(readRows_(ss, SHEET.faq)),
    reservations: parseReservations(readRows_(ss, SHEET.reservations)),
    state: stateText ? JSON.parse(stateText) : null,
    now: new Date(),
  };

  var reply = buildReply(event, ctx);

  if (reply.reservation) {
    reply = saveReservation_(ss, event, ctx);
  }
  if (reply.inquiry) {
    getOrCreateSheet_(ss, SHEET.inquiries, INQUIRY_HEADER).appendRow([
      new Date(),
      reply.inquiry.text,
      '未対応',
    ]);
  }
  if (stateKey) {
    if (reply.state) cache.put(stateKey, JSON.stringify(reply.state), STATE_SECONDS);
    else cache.remove(stateKey);
  }
  if (reply.messages.length) sendReply_(token, event.replyToken, reply.messages);
}

/**
 * 予約を記録する。同時に2人が同じ枠を押しても上限を超えないよう、ロックをかけてから
 * 予約シートを読み直し、もう一度組み立てる（埋まっていれば、予約せずに選び直してもらう返事になる）。
 */
function saveReservation_(ss, event, ctx) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = getOrCreateSheet_(ss, SHEET.reservations, RESERVATION_HEADER);
    var latest = parseReservations(readRows_(ss, SHEET.reservations));
    var reply = buildReply(event, Object.assign({}, ctx, { reservations: latest }));
    if (reply.reservation) sheet.appendRow(buildReservationRow(new Date(), reply.reservation));
    return reply;
  } finally {
    lock.releaseLock();
  }
}

/** Reply API で返事をする。失敗しても止めず、ログにだけ残す（トークンは書かない） */
function sendReply_(token, replyToken, messages) {
  if (!token) {
    console.error('スクリプトプロパティ ' + TOKEN_PROPERTY + ' がありません');
    return;
  }
  var response = UrlFetchApp.fetch(REPLY_URL, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token },
    payload: JSON.stringify({ replyToken: replyToken, messages: messages }),
    muteHttpExceptions: true,
  });
  var code = response.getResponseCode();
  if (code !== 200) console.error('LINEへの返事に失敗しました（HTTP ' + code + '）');
}

function ok_() {
  return ContentService.createTextOutput('OK');
}

// ---------- スプレッドシートの準備 ----------

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('LINEボット')
    .addItem('① シートを作る（架空のメニュー・FAQ入り）', 'setupSheets')
    .addToUi();
}

/** 設定・メニュー・FAQ・予約・要対応のシートを作る。すでにあるシートは触らない */
function setupSheets() {
  var ss = SpreadsheetApp.getActive();
  PropertiesService.getScriptProperties().setProperty(SPREADSHEET_ID_PROPERTY, ss.getId());

  var d = DEFAULT_SETTINGS;
  var weekdays = ['日', '月', '火', '水', '木', '金', '土'];
  fillSheet_(ss, SHEET.settings, [
    ['項目', '値', '説明'],
    ['店名', d.shopName, 'あいさつとメニューに使います'],
    [
      '定休日',
      d.closedWeekdays
        .map(function (n) {
          return weekdays[n];
        })
        .join('、'),
      '「月、木」のように「、」で区切る',
    ],
    ['予約の時間', d.timeSlots.join('、'), '予約を受ける時間。「、」で区切る'],
    ['何日先まで予約を受けるか', d.daysAhead, '今日を0日目として数える'],
    ['1枠の上限（組）', d.capacityPerSlot, '同じ日・同じ時間に受ける組数'],
    ['LINEで受ける人数の上限', d.maxPeople, 'これより多い人数は電話で受ける'],
    ['答えられないときの返事', d.handoffMessage, ''],
  ]);
  fillSheet_(ss, SHEET.menu, SAMPLE_MENU);
  fillSheet_(ss, SHEET.faq, SAMPLE_FAQ);
  getOrCreateSheet_(ss, SHEET.reservations, RESERVATION_HEADER);
  getOrCreateSheet_(ss, SHEET.inquiries, INQUIRY_HEADER);
  SpreadsheetApp.getUi().alert('シートを用意しました。README の「設定」に進んでください。');
}

function fillSheet_(ss, name, rows) {
  if (ss.getSheetByName(name)) return;
  var width = rows[0].length;
  var sheet = ss.insertSheet(name);
  sheet.getRange(1, 1, rows.length, width).setValues(rows);
  sheet.getRange(1, 1, 1, width).setFontWeight('bold');
  sheet.setFrozenRows(1);
  sheet.autoResizeColumns(1, width);
}

// ---------- 小さな部品 ----------

/** Webアプリからはアクティブなスプレッドシートが無いので、IDで開く */
function openSpreadsheet_() {
  var id = PropertiesService.getScriptProperties().getProperty(SPREADSHEET_ID_PROPERTY);
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActive();
}

function readRows_(ss, name) {
  var sheet = ss.getSheetByName(name);
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getDataRange().getValues().slice(1);
}

function getOrCreateSheet_(ss, name, header) {
  var sheet = ss.getSheetByName(name);
  if (sheet) return sheet;
  sheet = ss.insertSheet(name);
  sheet.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  return sheet;
}

/** ユーザーIDをそのまま使わず、ハッシュにしてキャッシュのキーにする */
function hash_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text)
    .map(function (b) {
      return ('0' + (b & 0xff).toString(16)).slice(-2);
    })
    .join('');
}
