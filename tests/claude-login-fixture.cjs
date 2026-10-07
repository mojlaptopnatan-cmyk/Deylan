process.stdout.write('https://claude.ai/oauth/authorize?state=fixture\n');
require('node:readline').createInterface({ input: process.stdin }).on('line', code => { if (code === 'fixture-code') process.exit(0); });
