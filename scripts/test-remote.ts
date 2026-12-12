import assert from 'node:assert/strict';
import { sshTarget } from '../electron/remote.ts';

for (const target of ['user@debian', 'debian-vm', 'user_1@192.168.1.50', 'user@example.org']) {
  assert.equal(sshTarget(' ' + target + ' '), target);
}
for (const target of ['', null, '-V', 'user@', 'user@host -v', 'user@host\nother', 'ssh://host', 'a;b', 'user@@host']) {
  assert.throws(() => sshTarget(target), /Введи адрес/);
}
console.log('Адреса сервера проверены.');
