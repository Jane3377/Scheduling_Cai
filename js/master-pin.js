/* 保底密碼(排班後台、備料後台共用)
 * 網頁上不顯示、不能在網頁修改；萬一後台 PIN 被改掉或忘記，用這組也能進去。
 * 這裡只存「指紋」(PBKDF2-SHA256，故意算很慢)，看不出原本的密碼。
 * 要換密碼：用新密碼重新算指紋，替換下面三個值即可(請找維護的人處理)。
 */
(function (root) {
  "use strict";
  const MASTER = {
    salt: "f8de2aa4c23e92c9fe39f7909022fa67",
    iterations: 200000,
    hash: "1001bf5cbdadd178300e53ccc6abf1ee1a7745fed77dcafe227324bb4693ae95",
  };
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const fromHex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
  // 輸入的字是不是保底密碼 → Promise<true/false>
  async function checkMasterPin(pin) {
    try {
      const p = String(pin || "").trim();
      if (!p || !(root.crypto && root.crypto.subtle)) return false;
      const key = await root.crypto.subtle.importKey("raw", new TextEncoder().encode(p), "PBKDF2", false, ["deriveBits"]);
      const bits = await root.crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: fromHex(MASTER.salt), iterations: MASTER.iterations }, key, 256);
      return hex(bits) === MASTER.hash;
    } catch (e) { console.warn("master pin check failed", e); return false; }
  }
  root.checkMasterPin = checkMasterPin;
})(window);
