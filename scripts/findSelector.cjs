const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');

const targetSelector = '0xf4d678b8';

function walk(dir) {
    let results = [];
    const list = fs.readdirSync(dir);
    list.forEach((file) => {
        file = path.join(dir, file);
        const stat = fs.statSync(file);
        if (stat && stat.isDirectory()) {
            results = results.concat(walk(file));
        } else if (file.endsWith('.json')) {
            results.push(file);
        }
    });
    return results;
}

console.log(`Searching for selector ${targetSelector}...`);
const files = walk('artifacts');
files.forEach(f => {
    try {
        const json = JSON.parse(fs.readFileSync(f));
        if (json.abi) {
            json.abi.forEach(item => {
                if (item.type === 'error') {
                    const sig = item.name + '(' + item.inputs.map(i => i.type).join(',') + ')';
                    const selector = ethers.id(sig).slice(0, 10);
                    if (selector === targetSelector) {
                        console.log(`\n✅ Found!`);
                        console.log(`  Signature: ${sig}`);
                        console.log(`  Contract:  ${json.contractName}`);
                        console.log(`  Source:    ${json.sourceName}`);
                    }
                }
            });
        }
    } catch (e) {}
});
