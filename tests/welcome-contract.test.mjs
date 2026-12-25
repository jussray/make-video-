import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const image=readFileSync(new URL('../assets/approved-welcome-reference.jpg',import.meta.url));
test('welcome preserves original approved reference bytes and displays only the art crop',()=>{
 assert.equal(createHash('sha256').update(image).digest('hex'),'b0f99bf0e1c34ee25cb4ba37ca6e01bb4838de9ff8596e527a5997833941fc04');
 assert.match(html,/<svg class="welcome-image" viewBox="520 80 650 444"[^>]*style="overflow:hidden"/);
 assert.match(html,/<image href="\.\/assets\/approved-welcome-reference\.jpg" x="0" y="0" width="1536" height="1024"/);
});
test('welcome links to the existing real local storyboard; not painted account/provider controls',()=>{
 assert.equal((html.match(/href="#studio"[^>]*>Start Creating/g)||[]).length,1);
 assert.equal((html.match(/id="studio"/g)||[]).length,1);
 assert.match(html,/<div class="app-shell" id="studio" tabindex="-1"/);
 const welcome=html.slice(html.indexOf('<section class="welcome"'),html.indexOf('<div class="app-shell"'));
 assert.doesNotMatch(welcome,/type="password"|<form\b|Continue with (Google|Apple)|Create Account|AI Video generation/i);
 assert.match(welcome,/No account required for this local editor/);
 for(const id of ['project-title','add-shot','preview','export-webm','makeimage-attach','soundtrack-file']) assert.ok(html.slice(html.indexOf('id="studio"')).includes('id="'+id+'"'),id);
});
