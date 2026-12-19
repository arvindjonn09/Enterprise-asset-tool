import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import {createInterface} from 'node:readline';
import {DatabaseSync} from 'node:sqlite';
import {sendMailboxEmail} from '../src/lib/microsoft/microsoft-mail.mjs';
assert.deepEqual(Object.keys(os.networkInterfaces()),['lo']);
assert.equal(process.getuid(),65534);
assert.deepEqual(Object.keys(process.env).sort(),['HOME','PATH','TMPDIR']);
const captures=[];
const sink=net.createServer(socket=>{
  let recipients=[],body=null;
  socket.write('220 localhost synthetic SMTP\r\n');
  createInterface({input:socket,crlfDelay:Infinity}).on('line',line=>{
    function reply(text){socket.write(text+'\r\n');}
    if(body){if(line!=='.'){body.push(line);return;}captures.push({recipients,body});body=null;reply('250 Accepted');return;}
    if(/^EHLO |^HELO /i.test(line))reply('250 localhost');
    else if(/^MAIL FROM:/i.test(line)){recipients=[];reply('250 OK');}
    else if(/^RCPT TO:/i.test(line)){recipients.push(line.match(/<([^>]+)>/)[1]);reply('250 OK');}
    else if(line==='DATA'){body=[];reply('354 End with dot');}
    else if(line==='QUIT')socket.end('221 Bye\r\n');
    else reply('502 Unsupported');
  });
});
await new Promise(resolve=>sink.listen(0,'127.0.0.1',resolve));
const db=new DatabaseSync(':memory:');
try {
 const to='custodian@example.invalid',cc='reviewer@example.invalid',subject='Synthetic onboarding notice';
 Object.assign(process.env,{SMTP_HOST:'127.0.0.1',SMTP_PORT:String(sink.address().port),SMTP_FROM:'sender@example.invalid',SMTP_AUTH:'false',SMTP_REQUIRE_TLS:'false',SMTP_COMPANY_SLUG:'invented',SMTP_ONBOARDING_ENABLED:'true',WORKFLOW_MAIL_TRANSPORT:'smtp'});
 db.exec("create table companies(id text, slug text,status text); insert into companies values ('c1','invented','active')");
 await sendMailboxEmail(db,'c1','onboarding',{to:[to],cc:[cc],subject,text:'Synthetic message'});
 assert.equal(captures.length,1);
 assert.deepEqual(captures[0].recipients.sort(),[to,cc].sort());
 assert.deepEqual(captures[0].body.slice(0,captures[0].body.indexOf('')).filter(line=>/^Subject:/i.test(line)),['Subject: '+subject]);
 console.log('PASS sendMailboxEmail onboarding SMTP branch: 1 message, exact To/Cc envelope, exact subject; local sink only.');
} finally {db.close();await new Promise(resolve=>sink.close(resolve));}

