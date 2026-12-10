const {test}=require('node:test');
const assert=require('node:assert/strict');
const {inferHubCapabilities,mergeHubCapabilities}=require('../src/main/hubCapabilities');
test('missing metadata is unknown rather than unsupported',()=>{
 const c=inferHubCapabilities({info:{id:'vision-tool-thinking-model'}});
 for(const capability of Object.values(c))assert.equal(capability.status,'unknown');
});
test('Hub tags supply advertised capabilities with their evidence',()=>{
 const c=inferHubCapabilities({info:{tags:['image-text-to-text','tool-calling','reasoning']},source:'owner/model'});
 for(const capability of Object.values(c)){assert.equal(capability.status,'supported');assert.equal(capability.source,'owner/model');assert.match(capability.detail,/Model tag/);}
});
test('vision configuration and tool/thinking template controls are recognized',()=>{
 const c=inferHubCapabilities({config:{vision_config:{}},tokenizer:{chat_template:'{% if tools %}{{ tools | tojson }}{% endif %}{% if enable_thinking %}<think>{% endif %}'}});
 for(const capability of Object.values(c))assert.equal(capability.status,'supported');
});
test('explicit false values take priority over tags and templates',()=>{
 const c=inferHubCapabilities({info:{tags:['vision','tool-calling','thinking'],cardData:{supports_vision:false}},config:{supports_tools:false,supports_reasoning:false},tokenizer:{chat_template:'tools tojson enable_thinking'}});
 for(const capability of Object.values(c))assert.equal(capability.status,'unsupported');
});
test('named templates are recognized without assuming every chat model has tools',()=>{
 assert.equal(inferHubCapabilities({tokenizer:{chat_template:[{name:'tools',template:'{% for tool in tools %}{{ tool | tojson }}{% endfor %}'}]}}).tools.status,'supported');
 assert.equal(inferHubCapabilities({tokenizer:{chat_template:'{% for message in messages %}{{ message.content }}{% endfor %}'}}).tools.status,'unknown');
});
test('base model fills only unknown capabilities and retains attribution',()=>{
 const own=inferHubCapabilities({info:{cardData:{supports_vision:false}},source:'quantized/model'});
 const base=inferHubCapabilities({info:{tags:['vision','tool-use','thinking']},source:'original/model'});
 const c=mergeHubCapabilities(own,base);
 assert.equal(c.vision.status,'unsupported');assert.equal(c.vision.source,'quantized/model');assert.equal(c.tools.source,'original/model');assert.equal(c.thinking.status,'supported');
});
