#!/usr/bin/env python3
"""Split Tor's geoip file (apt: tor-geoipdb) into geoip/<cc>.bin = little-endian u32 [start,end] pairs.
usage: python3 make_geoip.py [/usr/share/tor/geoip] [outdir]"""
import os, sys, struct, collections
src = sys.argv[1] if len(sys.argv) > 1 else '/usr/share/tor/geoip'
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'geoip')
by = collections.defaultdict(bytearray)
for line in open(src):
    if line.startswith('#') or not line.strip(): continue
    lo, hi, cc = line.strip().split(',')[:3]
    if len(cc) == 2 and cc.isalpha(): by[cc.lower()] += struct.pack('<II', int(lo), int(hi))
os.makedirs(out, exist_ok=True)
for cc, b in by.items(): open(os.path.join(out, cc + '.bin'), 'wb').write(b)
open(os.path.join(out, 'index.txt'), 'w').write('\n'.join(sorted(by)) + '\n')
print(len(by), 'countries,', sum(map(len, by.values())), 'bytes ->', out)
