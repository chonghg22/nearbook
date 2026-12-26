# fake camera frame: a plain desk with an undecodable bar pattern (no real book, no real ISBN)
W,H=720,1280
Y=bytearray([70])*(W*H)
def rect(x,y,w,h,v):
    for r in range(y,y+h): Y[r*W+x:r*W+x+w]=bytes([v])*w
rect(150,345,420,280,225)
x=185; i=0
for w in [6,4,12,4,8,6,4,14,6,4,10,4,6,12,4,8,4,6,14,4,8,6,4,10,6,4,8]:
    if x+w>535: break
    rect(x,385,w,180,30); x+=w+6
uv=bytes([128])*(W*H//4)
with open('cam.y4m','wb') as f:
    f.write(b'YUV4MPEG2 W720 H1280 F5:1 Ip A1:1 C420jpeg\n')
    for _ in range(5): f.write(b'FRAME\n'+bytes(Y)+uv+uv)
