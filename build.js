/* =========================================================
 * 把模块化源码打包成单个最终文件：火柴人对战.html
 * 内联全部 CSS / JS，可直接双击打开或发给手机，无需服务器
 * 运行：node build.js
 * ======================================================= */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;

let html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'css', 'style.css'), 'utf8');
const CSS_TAG = '<link rel="stylesheet" href="css/style.css">';
if (!html.includes(CSS_TAG)) throw new Error('index.html 中找不到样式引用');

html = html.replace(CSS_TAG, '<style>\n' + css.replace(/<\/style/gi, '<\\/style') + '\n</style>');

const SCRIPTS = ['weapons', 'maps', 'physics', 'input', 'desktop', 'stats', 'net', 'game'];
SCRIPTS.forEach(name => {
  const tag = '<script src="js/' + name + '.js"></script>';
  if (!html.includes(tag)) throw new Error('index.html 中找不到脚本引用: ' + tag);
  const src = fs.readFileSync(path.join(ROOT, 'js', name + '.js'), 'utf8')
    .replace(/<\/script/gi, '<\\/script');
  html = html.replace(tag, '<script>\n/* ---- ' + name + '.js ---- */\n' + src + '\n</script>');
});

if (/<script\s+src=|<link\s+rel="stylesheet"/i.test(html)) {
  throw new Error('打包后仍存在外部资源引用，单文件版可能打不开');
}

const out = path.join(ROOT, '火柴人对战.html');
fs.writeFileSync(out, html, 'utf8');
console.log('已生成最终文件: ' + out);
console.log('文件大小: ' + (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1) + ' KB · 全部资源已内联');
