'use strict'
// Build only into a brand-new output folder. Keep every asset inside the
// function bundle so even direct requests run through the same password check.
const fs = require('node:fs')
const path = require('node:path')
const source = path.resolve(__dirname, '../../../launch')
const banner = '<form method="post" action="/lock" style="font:500 13px/1.4 system-ui;display:flex;justify-content:center;align-items:center;gap:14px;background:#edf6ff;color:#284762;padding:5px 14px"><span>Private preview · Use sample details only</span><button type="submit" style="font:inherit;min-height:40px;color:inherit;text-decoration:underline;white-space:nowrap;background:none;border:0;cursor:pointer">Lock preview</button></form>'

function change(text, before, after) {
  if (text.split(before).length !== 2) throw new Error('Preview source changed. Check ' + before)
  return text.replace(before, () => after)
}

function build(directory) {
  const output = path.resolve(directory)
  fs.mkdirSync(output, {mode: 0o700})
  const bundle = path.join(output, 'functions', 'index.func')
  const content = path.join(bundle, 'content')
  fs.mkdirSync(path.join(content, 'assets'), {recursive:true})
  fs.mkdirSync(path.join(content, 'registry'))
  function json(file, object) {
    fs.writeFileSync(file, JSON.stringify(object) + '\n')
  }
  json(path.join(output, 'config.json'), {
    version:3, routes:[{src:'^/(.*)$', dest:'/index?__route=$1'}]
  })
  json(path.join(output, 'builds.json'), {target:'production',builds:[]})
  json(path.join(bundle, '.vc-config.json'), {
    runtime:'nodejs24.x', handler:'index.js', launcherType:'Nodejs',
    shouldAddHelpers:false, shouldAddSourcemapSupport:false, maxDuration:10
  })
  fs.copyFileSync(path.join(__dirname, 'handler.cjs'), path.join(bundle, 'index.js'))
  const files = ['style.css','account.css','list.css','account.js','list.js','preview.js','index.html','list.html']
  for (const file of ['mark.svg','search.webp','types.webp','sell.webp','inter-normal.woff2',
    'fraunces-italic.woff2','fraunces-normal.woff2','inter-LICENSE.txt','fraunces-LICENSE.txt']) {
    files.push('assets/' + file)
  }
  for (const bucket of '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ') files.push('registry/' + bucket + '.json')
  files.push('registry/README.txt')
  for (const file of files) {
    const from = path.join(source, file)
    const to = path.join(content, file)
    if (fs.realpathSync(from) !== from || !fs.lstatSync(from).isFile()) throw new Error('Unexpected file ' + file)
    if (file.endsWith('.html')) {
      const html = fs.readFileSync(from, 'utf8').replace('content="no-referrer"', 'content="same-origin"')
      fs.writeFileSync(to, change(html, '<body>', '<body>\n' + banner))
    } else if (file === 'list.js') {
      fs.writeFileSync(to, change(fs.readFileSync(from,'utf8'), "credentials:'omit'", "credentials:'same-origin'"))
    } else if (file === 'preview.js') {
      fs.writeFileSync(to, change(fs.readFileSync(from,'utf8'), '\nbuyerAlerts();', '\n// Private demo. Signups disabled.'))
    } else {
      fs.copyFileSync(from, to)
    }
  }
  const gate = fs.readFileSync(path.join(__dirname, 'gate.html'), 'utf8')
  const mark = fs.readFileSync(path.join(content, 'assets/mark.svg'), 'utf8')
  fs.writeFileSync(path.join(bundle, 'gate.html'), change(gate, '<!--mark-->', mark))
  return bundle
}
if (require.main === module) build(process.argv[2])
module.exports = build
