# Monta il body scan: segmenti della voce HeyGen + pause di silenzio. Uso: python3 build_body_scan.py src.wav out.mp3
import json, subprocess, sys, pathlib
cfg = json.loads((pathlib.Path(__file__).parent / 'body-scan.json').read_text())
f, parts = [f"anullsrc=r=44100:cl=mono,atrim=0:{cfg['lead']}[s0]"], ['[s0]']
for i, ((a, b), p) in enumerate(zip(cfg['cuts'], cfg['pauses'])):
    f.append(f"[0:a]atrim={a}:{b},asetpts=PTS-STARTPTS,aformat=sample_rates=44100:channel_layouts=mono,afade=t=in:d=0.04,afade=t=out:st={b-a-0.06:.3f}:d=0.06[c{i}]")
    f.append(f"anullsrc=r=44100:cl=mono,atrim=0:{p}[p{i}]")
    parts += [f'[c{i}]', f'[p{i}]']
f.append(''.join(parts) + f"concat=n={len(parts)}:v=0:a=1[out]")
pathlib.Path('graph.txt').write_text(';\n'.join(f))
subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', sys.argv[1], '-filter_complex_script', 'graph.txt', '-map', '[out]', '-ac', '1', '-ar', '44100', '-b:a', '128k', sys.argv[2]], check=True)
