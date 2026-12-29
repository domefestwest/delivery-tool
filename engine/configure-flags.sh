# The FFmpeg feature list, shared by every platform build.
# Everything is off unless it is named here: the tool only opens local files
# (no network, no capture devices), which keeps it small and gives a damaged or
# hostile file far less code to reach.
ENGINE_FLAGS=(
  --disable-everything --disable-autodetect --disable-network --disable-doc
  --disable-debug --disable-ffplay --enable-gpl
  --enable-static --disable-shared --enable-zlib --enable-libx265
  --enable-protocol=file,pipe
  --enable-demuxer=mov,matroska,mxf,avi,mpegts,hevc,h264,image2,image2pipe,wav,w64,aiff,caf,flac,mp3,aac,ogg
  --enable-muxer=mp4,mov,wav,image2,image2pipe,null,framemd5,hash,streamhash,rawvideo
  --enable-decoder=hevc,h264,prores,prores_raw,dnxhd,cfhd,ffv1,vp9,mpeg2video,mpeg4,mjpeg,qtrle,rawvideo,v210,v410,notchlc,png,exr,tiff,dpx
  --enable-decoder=wrapped_avframe,pcm_s16le_planar,pcm_s24le_planar,aac,ac3,eac3,alac,flac,mp3,mp3float,opus,vorbis
  --enable-decoder=pcm_s16le,pcm_s16be,pcm_s24le,pcm_s24be,pcm_s32le,pcm_s32be,pcm_f32le,pcm_f32be,pcm_f64le,pcm_f64be,pcm_u8,pcm_s8
  --enable-encoder=libx265,pcm_f32le,pcm_s16le,pcm_s24le,png,mjpeg,rawvideo,wrapped_avframe,ffv1,exr,prores_ks,aac
  --enable-parser=hevc,h264,vp9,mpeg4video,mpegvideo,mpegaudio,aac,ac3,flac,opus,vorbis,mjpeg,png,dnxhd
  --enable-bsf=hevc_mp4toannexb,h264_mp4toannexb,extract_extradata,hevc_metadata
  --enable-filter=scale,format,aformat,aresample,anull,null,pan,join,amerge,channelsplit,channelmap,astats,volume,ebur128,crop,setsar,setpts,fps,trim,atrim,lut3d,lutrgb,colorspace,setparams,blackdetect,select,premultiply,alphaextract,overlay,color,testsrc2,sine,aevalsrc,anullsrc,concat,tile,highpass,lowpass
  --enable-indev=lavfi
)
