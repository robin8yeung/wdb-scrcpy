#define SDL_MAIN_HANDLED
#include <SDL.h>
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/imgutils.h>
#include <libswscale/swscale.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#ifdef _WIN32
#include <io.h>
#include <fcntl.h>
#include <windows.h>
#include <shellapi.h>
#define input_read _read
#else
#include <unistd.h>
#define input_read read
#endif
#include "app_icon.h"
#include "command_keys.h"
#include "cursor.h"
#ifdef __APPLE__
void wdb_apply_app_icon(void);
#endif
#ifdef _WIN32
static char **unicode_args; static int unicode_count;
static void free_unicode_args(void) { if(unicode_args) { for(int i=0;i<unicode_count;i++) free(unicode_args[i]); free(unicode_args); } }
static int windows_utf8_args(int *argc,char ***argv) {
    LPWSTR *wide=CommandLineToArgvW(GetCommandLineW(),&unicode_count);
    if(!wide)return 0;
    unicode_args=calloc((size_t)unicode_count+1,sizeof(char *));
    if(!unicode_args) {LocalFree(wide);return 0;}
    atexit(free_unicode_args);
    for(int i=0;i<unicode_count;i++) {
        int length=WideCharToMultiByte(CP_UTF8,0,wide[i],-1,NULL,0,NULL,NULL);
        unicode_args[i]=malloc((size_t)length);
        if(!unicode_args[i]) {LocalFree(wide);return 0;}
        WideCharToMultiByte(CP_UTF8,0,wide[i],-1,unicode_args[i],length,NULL,NULL);
    }
    LocalFree(wide); *argc=unicode_count; *argv=unicode_args; return 1;
}
#endif

typedef struct {
    SDL_mutex *mutex;
    AVFrame *pending;
    CursorImage *cursor_pending;
    SDL_atomic_t quit, done, failed, frames;
    int width, height, no_control, decode_only, framed_input;
    unsigned video_remaining;
    const char *container;
} State;

static void emit(const char *json) { puts(json); fflush(stdout); }
static void text(const char *value) {
    fputs("{\"type\":\"text\",\"text\":\"", stdout);
    for (const unsigned char *p=(const unsigned char *)value; *p; p++) {
        if (*p=='"' || *p=='\\') { putchar('\\'); putchar(*p); }
        else if (*p<32) printf("\\u%04x",*p);
        else putchar(*p);
    }
    fputs("\"}\n",stdout); fflush(stdout);
}
static void paste_text(void) {
    char *value=SDL_GetClipboardText();
    if (!value) return;
    size_t length=strlen(value);
    if (length>65536) { fprintf(stderr,"Clipboard text exceeds 64 KiB\n"); SDL_free(value); return; }
    // Keep each JSON control bounded and avoid cutting a UTF-8 code point.
    for (size_t offset=0;offset<length;) {
        size_t end=offset+4096; if(end>length)end=length;
        while(end<length && (((unsigned char)value[end]&0xc0)==0x80)) end--;
        char saved=value[end]; value[end]='\0'; text(value+offset); value[end]=saved; offset=end;
    }
    SDL_free(value);
}
static int read_exact(State *s,unsigned char *bytes,unsigned length) {
    unsigned done=0;
    while(done<length) { if(SDL_AtomicGet(&s->quit))return 0;int count=(int)input_read(0,bytes+done,length-done);if(count<=0)return done?-1:0;done+=(unsigned)count; }
    return 1;
}
static int read_media(void *opaque, uint8_t *buf, int size) {
    State *s=opaque;
    if (SDL_AtomicGet(&s->quit)) return AVERROR_EOF;
    if(s->framed_input) {
        while(!s->video_remaining) {
            unsigned char header[5];int result=read_exact(s,header,5);if(result<=0)return result<0?AVERROR_INVALIDDATA:AVERROR_EOF;
            unsigned length=((unsigned)header[0]<<24)|((unsigned)header[1]<<16)|((unsigned)header[2]<<8)|header[3];
            if(length<1 || length>1048577)return AVERROR_INVALIDDATA;
            length--;
            if(header[4]==2){s->video_remaining=length;continue;}
            if(header[4]!=6 || length<9 || length>9+256*256*4)return AVERROR_INVALIDDATA;
            unsigned char *payload=malloc(length);if(!payload)return AVERROR(ENOMEM);
            result=read_exact(s,payload,length);CursorImage *image=result==1?cursor_packet(payload,length):NULL;free(payload);
            if(!image)return AVERROR_INVALIDDATA;
            SDL_LockMutex(s->mutex);cursor_image_free(s->cursor_pending);s->cursor_pending=image;SDL_UnlockMutex(s->mutex);
            if(!s->decode_only){SDL_Event event;SDL_zero(event);event.type=SDL_USEREVENT;SDL_PushEvent(&event);}
        }
        if((unsigned)size>s->video_remaining)size=(int)s->video_remaining;
        int count=(int)input_read(0,buf,(unsigned)size);if(count<=0)return AVERROR_INVALIDDATA;s->video_remaining-=(unsigned)count;return count;
    }
    int count=(int)input_read(0,buf,(unsigned)size);
    return count>0 ? count : AVERROR_EOF;
}
static int interrupted(void *opaque) { return SDL_AtomicGet(&((State *)opaque)->quit); }
static void publish(State *s, AVFrame *frame) {
    if (SDL_AtomicAdd(&s->frames, 1) == 0) {
        printf("{\"event\":\"first-frame\",\"width\":%d,\"height\":%d}\n",frame->width,frame->height); fflush(stdout);
    }
    if (s->decode_only) return;
    AVFrame *copy=av_frame_clone(frame);
    if (!copy) { SDL_AtomicSet(&s->failed,1); return; }
    SDL_LockMutex(s->mutex);
    av_frame_free(&s->pending); s->pending=copy;
    SDL_UnlockMutex(s->mutex);
    SDL_Event event; SDL_zero(event); event.type=SDL_USEREVENT; SDL_PushEvent(&event);
}
static int decode(void *opaque) {
    State *s=opaque;
    AVFormatContext *format=avformat_alloc_context();
    AVCodecContext *codec=NULL;
    AVIOContext *io=NULL;
    AVPacket *packet=av_packet_alloc();
    AVFrame *frame=av_frame_alloc(), *converted=av_frame_alloc();
    struct SwsContext *scale=NULL;
    int opened=0, result=0, stream=-1;
    uint8_t *bytes=av_malloc(65536);
    if (!format || !packet || !frame || !converted || !bytes) { result=AVERROR(ENOMEM); goto cleanup; }
    io=avio_alloc_context(bytes,65536,0,s,read_media,NULL,NULL);
    if (!io) { av_free(bytes); result=AVERROR(ENOMEM); goto cleanup; }
    format->pb=io;
    format->flags|=AVFMT_FLAG_CUSTOM_IO|AVFMT_FLAG_NOBUFFER;
    format->interrupt_callback.callback=interrupted; format->interrupt_callback.opaque=s;
    AVDictionary *options=NULL;
    av_dict_set(&options,"probesize","32768",0);
    av_dict_set(&options,"analyzeduration","0",0);
    const AVInputFormat *input_format=av_find_input_format(s->container);
    if(!input_format) { av_dict_free(&options); result=AVERROR_DEMUXER_NOT_FOUND; goto cleanup; }
    result=avformat_open_input(&format,"pipe:0",input_format,&options);
    av_dict_free(&options);
    if (result<0) goto cleanup;
    opened=1;
    for (unsigned i=0;i<format->nb_streams;i++) if (format->streams[i]->codecpar->codec_type==AVMEDIA_TYPE_VIDEO) { stream=(int)i; break; }
    if (stream<0) { result=AVERROR_STREAM_NOT_FOUND; goto cleanup; }
    const AVCodec *decoder=avcodec_find_decoder(format->streams[stream]->codecpar->codec_id);
    if (!decoder) { result=AVERROR_DECODER_NOT_FOUND; goto cleanup; }
    codec=avcodec_alloc_context3(decoder);
    if (!codec) { result=AVERROR(ENOMEM); goto cleanup; }
    if ((result=avcodec_parameters_to_context(codec,format->streams[stream]->codecpar))<0) goto cleanup;
    codec->thread_count=2; codec->thread_type=FF_THREAD_SLICE; codec->flags|=AV_CODEC_FLAG_LOW_DELAY;
    if ((result=avcodec_open2(codec,decoder,NULL))<0) goto cleanup;
    while (!SDL_AtomicGet(&s->quit) && (result=av_read_frame(format,packet))>=0) {
        if (packet->stream_index==stream) {
            result=avcodec_send_packet(codec,packet);
            if (result<0) { av_packet_unref(packet); goto cleanup; }
            while ((result=avcodec_receive_frame(codec,frame))>=0) {
                if (frame->width<1 || frame->height<1 || frame->width>8192 || frame->height>8192) { result=AVERROR_INVALIDDATA; av_packet_unref(packet); goto cleanup; }
                if (frame->format==AV_PIX_FMT_YUV420P) publish(s,frame);
                else {
                    av_frame_unref(converted); converted->format=AV_PIX_FMT_YUV420P; converted->width=frame->width; converted->height=frame->height;
                    if ((result=av_frame_get_buffer(converted,32))<0) { av_packet_unref(packet); goto cleanup; }
                    scale=sws_getCachedContext(scale,frame->width,frame->height,frame->format,frame->width,frame->height,AV_PIX_FMT_YUV420P,SWS_BILINEAR,NULL,NULL,NULL);
                    if (!scale) { result=AVERROR(ENOMEM); av_packet_unref(packet); goto cleanup; }
                    sws_scale(scale,(const uint8_t *const *)frame->data,frame->linesize,0,frame->height,converted->data,converted->linesize);
                    publish(s,converted);
                }
                av_frame_unref(frame);
            }
            if (result!=AVERROR(EAGAIN) && result!=AVERROR_EOF) { av_packet_unref(packet); goto cleanup; }
        }
        av_packet_unref(packet);
    }
    if (result==AVERROR_EOF) result=0;
cleanup:
    if (result<0 && !SDL_AtomicGet(&s->quit)) {
        char message[AV_ERROR_MAX_STRING_SIZE]; av_strerror(result,message,sizeof(message));
        fprintf(stderr,"Native video decoder: %s\n",message); SDL_AtomicSet(&s->failed,1);
    }
    sws_freeContext(scale); av_frame_free(&frame); av_frame_free(&converted); av_packet_free(&packet); avcodec_free_context(&codec);
    if (opened) avformat_close_input(&format); else avformat_free_context(format);
    if (io) { av_freep(&io->buffer); avio_context_free(&io); }
    SDL_AtomicSet(&s->done,1);
    return result<0 ? 1 : 0;
}
static SDL_Rect fitted(int w,int h,int width,int height) {
    double factor=fmin((double)w/width,(double)h/height);
    SDL_Rect r={(w-(int)(width*factor))/2,(h-(int)(height*factor))/2,(int)(width*factor),(int)(height*factor)};
    return r;
}
static int pointer(SDL_Window *window, State *s, int x,int y, int dragging) {
    if(!(SDL_GetWindowFlags(window)&SDL_WINDOW_INPUT_FOCUS))return 0;
    int w,h; SDL_GetWindowSize(window,&w,&h); SDL_Rect r=fitted(w,h,s->width,s->height);
    if (r.w<=0 || r.h<=0 || (!dragging && (x<r.x || x>=r.x+r.w || y<r.y || y>=r.y+r.h))) return 0;
    double nx=fmax(0,fmin(1,(double)(x-r.x)/r.w)), ny=fmax(0,fmin(1,(double)(y-r.y)/r.h));
    printf("{\"type\":\"pointer\",\"x\":%.8f,\"y\":%.8f}\n",nx,ny); fflush(stdout); return 1;
}
static const char *key_code(SDL_Scancode code,char *buffer,size_t size) {
    if (code>=SDL_SCANCODE_A && code<=SDL_SCANCODE_Z) { snprintf(buffer,size,"Key%c",'A'+code-SDL_SCANCODE_A); return buffer; }
    if (code>=SDL_SCANCODE_1 && code<=SDL_SCANCODE_9) { snprintf(buffer,size,"Digit%d",1+code-SDL_SCANCODE_1); return buffer; }
    if (code==SDL_SCANCODE_0) return "Digit0";
    if (code>=SDL_SCANCODE_F1 && code<=SDL_SCANCODE_F12) { snprintf(buffer,size,"F%d",1+code-SDL_SCANCODE_F1); return buffer; }
    if (code>=SDL_SCANCODE_F13 && code<=SDL_SCANCODE_F24) { snprintf(buffer,size,"F%d",13+code-SDL_SCANCODE_F13); return buffer; }
    switch(code) {
        case SDL_SCANCODE_RETURN:return "Enter"; case SDL_SCANCODE_ESCAPE:return "Escape"; case SDL_SCANCODE_TAB:return "Tab";
        case SDL_SCANCODE_SPACE:return "Space"; case SDL_SCANCODE_BACKSPACE:return "Backspace"; case SDL_SCANCODE_DELETE:return "Delete";
        case SDL_SCANCODE_INSERT:return "Insert"; case SDL_SCANCODE_HOME:return "Home"; case SDL_SCANCODE_END:return "End";
        case SDL_SCANCODE_PAGEUP:return "PageUp"; case SDL_SCANCODE_PAGEDOWN:return "PageDown";
        case SDL_SCANCODE_LEFT:return "ArrowLeft"; case SDL_SCANCODE_RIGHT:return "ArrowRight"; case SDL_SCANCODE_UP:return "ArrowUp"; case SDL_SCANCODE_DOWN:return "ArrowDown";
        case SDL_SCANCODE_LCTRL:return "ControlLeft"; case SDL_SCANCODE_RCTRL:return "ControlRight";
        case SDL_SCANCODE_LSHIFT:return "ShiftLeft"; case SDL_SCANCODE_RSHIFT:return "ShiftRight";
        case SDL_SCANCODE_LALT:return "AltLeft"; case SDL_SCANCODE_RALT:return "AltRight";
        case SDL_SCANCODE_LGUI:return "MetaLeft"; case SDL_SCANCODE_RGUI:return "MetaRight";
        case SDL_SCANCODE_CAPSLOCK:return "CapsLock"; case SDL_SCANCODE_MINUS:return "Minus"; case SDL_SCANCODE_EQUALS:return "Equal";
        case SDL_SCANCODE_LEFTBRACKET:return "BracketLeft"; case SDL_SCANCODE_RIGHTBRACKET:return "BracketRight";
        case SDL_SCANCODE_BACKSLASH:return "Backslash"; case SDL_SCANCODE_SEMICOLON:return "Semicolon"; case SDL_SCANCODE_APOSTROPHE:return "Quote";
        case SDL_SCANCODE_GRAVE:return "Backquote"; case SDL_SCANCODE_COMMA:return "Comma"; case SDL_SCANCODE_PERIOD:return "Period"; case SDL_SCANCODE_SLASH:return "Slash";
        default:return NULL;
    }
}
static int printable(SDL_Scancode code) { return (code>=SDL_SCANCODE_A && code<=SDL_SCANCODE_0) || (code>=SDL_SCANCODE_SPACE && code<=SDL_SCANCODE_SLASH); }
static void key(SDL_Scancode code,int down) {
    char buffer[32]; const char *name=key_code(code,buffer,sizeof(buffer));
    if (name) { printf("{\"type\":\"key\",\"code\":\"%s\",\"down\":%s}\n",name,down?"true":"false"); fflush(stdout); }
}
static int button(Uint8 b) { switch(b) { case SDL_BUTTON_LEFT:return 0; case SDL_BUTTON_MIDDLE:return 1; case SDL_BUTTON_RIGHT:return 2; case SDL_BUTTON_X1:return 3; case SDL_BUTTON_X2:return 4; default:return -1; } }
int main(int argc,char **argv) {
#ifdef _WIN32
    if(!windows_utf8_args(&argc,&argv)) return 2;
#endif
    State s; SDL_zero(s); s.width=1920; s.height=1080; s.container="mov";
    const char *title="wdb-scrcpy";
    int fullscreen=0, borderless=0, top=0, window_width=0, window_height=0;
    for (int i=1;i<argc;i++) {
        if (!strcmp(argv[i],"--build-info")) {
            SDL_version version; SDL_GetVersion(&version);
#if defined(__aarch64__) || defined(_M_ARM64)
            const char *arch="arm64";
#else
            const char *arch="x64";
#endif
            printf("{\"arch\":\"%s\",\"ffmpeg\":\"%s\",\"ffmpegLicense\":\"%s\",\"sdl\":\"%u.%u.%u\"}\n",arch,av_version_info(),avcodec_license(),version.major,version.minor,version.patch); return 0;
        }
        if (!strcmp(argv[i],"--decode-only")) s.decode_only=1;
        else if (!strcmp(argv[i],"--framed-input")) s.framed_input=1;
        else if (!strcmp(argv[i],"--no-control")) s.no_control=1;
        else if (!strcmp(argv[i],"--fullscreen")) fullscreen=1;
        else if (!strcmp(argv[i],"--borderless")) borderless=1;
        else if (!strcmp(argv[i],"--always-on-top")) top=1;
        else if (i+1<argc && !strcmp(argv[i],"--width")) s.width=atoi(argv[++i]);
        else if (i+1<argc && !strcmp(argv[i],"--height")) s.height=atoi(argv[++i]);
        else if (i+1<argc && !strcmp(argv[i],"--window-width")) window_width=atoi(argv[++i]);
        else if (i+1<argc && !strcmp(argv[i],"--window-height")) window_height=atoi(argv[++i]);
        else if (i+1<argc && !strcmp(argv[i],"--format")) {
            s.container=argv[++i];
            if(strcmp(s.container,"mov") && strcmp(s.container,"nut")) { fprintf(stderr,"Unsupported native media container\n"); return 2; }
        }
        else if (i+1<argc && !strcmp(argv[i],"--title")) title=argv[++i];
        else { fprintf(stderr,"Unknown native viewer argument: %s\n",argv[i]); return 2; }
    }
    if (s.width<2 || s.width>8192 || s.height<2 || s.height>8192 || window_width<0 || window_height<0) return 2;
#ifdef _WIN32
    _setmode(_fileno(stdin),_O_BINARY); _setmode(_fileno(stdout),_O_BINARY);
#endif
    SDL_SetMainReady(); SDL_SetHint("SDL_APP_NAME","wdb-scrcpy"); SDL_SetHint("SDL_IME_SHOW_UI","1");
    if (SDL_Init(s.decode_only ? SDL_INIT_TIMER : SDL_INIT_VIDEO|SDL_INIT_EVENTS|SDL_INIT_TIMER)<0) { fprintf(stderr,"SDL: %s\n",SDL_GetError()); return 1; }
    s.mutex=SDL_CreateMutex();
    if (!s.mutex) { SDL_Quit(); return 1; }
    if (s.decode_only) { emit("{\"event\":\"decoder-ready\"}"); int result=decode(&s); printf("{\"event\":\"decoded\",\"frames\":%d}\n",SDL_AtomicGet(&s.frames)); cursor_image_free(s.cursor_pending); SDL_DestroyMutex(s.mutex); SDL_Quit(); return result; }
#if defined(__APPLE__) || defined(_WIN32)
    const char *driver=SDL_GetCurrentVideoDriver();
#ifdef __APPLE__
    const char *expected_driver="cocoa";
#else
    const char *expected_driver="windows";
#endif
    if(!driver || strcmp(driver,expected_driver)) { fprintf(stderr,"Native window backend required: expected %s, got %s\n",expected_driver,driver?driver:"none"); SDL_DestroyMutex(s.mutex); SDL_Quit(); return 1; }
#endif
    SDL_Rect usable; if (SDL_GetDisplayUsableBounds(0,&usable)<0) { usable.w=1600; usable.h=1000; }
    double factor=fmin(1,fmin((double)usable.w*.8/s.width,(double)usable.h*.8/s.height));
    int w=window_width ? window_width : (int)(s.width*factor), h=window_height ? window_height : (int)(s.height*factor);
    if(window_width && !window_height) h=(int)((double)window_width*s.height/s.width);
    if(window_height && !window_width) w=(int)((double)window_height*s.width/s.height);
    SDL_Window *window=SDL_CreateWindow(title,SDL_WINDOWPOS_CENTERED,SDL_WINDOWPOS_CENTERED,w,h,SDL_WINDOW_RESIZABLE|SDL_WINDOW_ALLOW_HIGHDPI|(borderless?SDL_WINDOW_BORDERLESS:0)|(top?SDL_WINDOW_ALWAYS_ON_TOP:0));
    if (!window) { fprintf(stderr,"SDL window: %s\n",SDL_GetError()); SDL_DestroyMutex(s.mutex); SDL_Quit(); return 1; }
    SDL_Surface *icon=SDL_CreateRGBSurfaceWithFormatFrom((void *)app_icon_rgba,app_icon_width,app_icon_height,32,app_icon_width*4,SDL_PIXELFORMAT_RGBA32);
    if (icon) { SDL_SetWindowIcon(window,icon); SDL_FreeSurface(icon); }
    #ifdef __APPLE__
    wdb_apply_app_icon();
    #endif
    if (fullscreen) SDL_SetWindowFullscreen(window,SDL_WINDOW_FULLSCREEN_DESKTOP);
    SDL_Renderer *renderer=SDL_CreateRenderer(window,-1,SDL_RENDERER_ACCELERATED);
    if (!renderer) renderer=SDL_CreateRenderer(window,-1,SDL_RENDERER_SOFTWARE);
    if (!renderer) { fprintf(stderr,"SDL renderer: %s\n",SDL_GetError()); SDL_DestroyWindow(window); SDL_DestroyMutex(s.mutex); SDL_Quit(); return 1; }
    SDL_SetRenderDrawColor(renderer,0,0,0,255); SDL_RenderClear(renderer); SDL_RenderPresent(renderer);
    SDL_RaiseWindow(window);
    SDL_SetWindowInputFocus(window);
    SDL_Thread *worker=SDL_CreateThread(decode,"wdb-video",&s);
    if (!worker) { SDL_DestroyRenderer(renderer); SDL_DestroyWindow(window); SDL_DestroyMutex(s.mutex); SDL_Quit(); return 1; }
    SDL_Texture *texture=NULL; int tw=0,th=0,ready=0,dragging=0,running=1;
    unsigned char keys[SDL_NUM_SCANCODES]; memset(keys,0,sizeof(keys));
    CommandKeys command_keys; command_keys_reset(&command_keys);
    unsigned rendered=0; Uint64 last_stats=SDL_GetTicks64();
    CursorView cursor_view={0};cursor_view.applied=-1;
    SDL_StartTextInput();
    while (running) {
        SDL_Event event;
        int moved=0,mx=0,my=0;
        if (SDL_WaitEventTimeout(&event,8)) do {
            if (event.type==SDL_QUIT || (event.type==SDL_WINDOWEVENT && event.window.event==SDL_WINDOWEVENT_CLOSE)) { running=0; break; }
            if (event.type==SDL_WINDOWEVENT && event.window.event==SDL_WINDOWEVENT_FOCUS_LOST) { emit("{\"type\":\"release\"}"); memset(keys,0,sizeof(keys)); command_keys_reset(&command_keys); dragging=0; SDL_CaptureMouse(SDL_FALSE); }
            if (event.type==SDL_KEYDOWN && event.key.keysym.scancode==SDL_SCANCODE_F && (event.key.keysym.mod & KMOD_ALT)) {
                emit("{\"type\":\"release\"}"); memset(keys,0,sizeof(keys)); command_keys_reset(&command_keys); fullscreen=!fullscreen;
                SDL_SetWindowFullscreen(window,fullscreen?SDL_WINDOW_FULLSCREEN_DESKTOP:0); continue;
            }
            if (s.no_control) continue;
            if (event.type==SDL_MOUSEMOTION) { moved=1; mx=event.motion.x; my=event.motion.y; }
            else if (event.type==SDL_MOUSEBUTTONDOWN || event.type==SDL_MOUSEBUTTONUP) {
                int b=button(event.button.button),down=event.type==SDL_MOUSEBUTTONDOWN;
                moved=0;
                if (b>=0 && pointer(window,&s,event.button.x,event.button.y,dragging)) {
                    printf("{\"type\":\"button\",\"button\":%d,\"down\":%s}\n",b,down?"true":"false"); fflush(stdout);
                    dragging=down; SDL_CaptureMouse(down?SDL_TRUE:SDL_FALSE);
                }
            } else if (event.type==SDL_MOUSEWHEEL) {
                int px,py;SDL_GetMouseState(&px,&py);int ww,wh;SDL_GetWindowSize(window,&ww,&wh);SDL_Rect area=fitted(ww,wh,s.width,s.height);
                if(!(SDL_GetWindowFlags(window)&SDL_WINDOW_INPUT_FOCUS) || px<area.x || px>=area.x+area.w || py<area.y || py>=area.y+area.h)continue;
                int delta=event.wheel.y*120*(event.wheel.direction==SDL_MOUSEWHEEL_FLIPPED?-1:1); if(delta>1200)delta=1200; if(delta< -1200)delta= -1200;
                printf("{\"type\":\"wheel\",\"delta\":%d}\n",delta); fflush(stdout);
            } else if (event.type==SDL_KEYDOWN || event.type==SDL_KEYUP) {
                SDL_Scancode code=event.key.keysym.scancode;
                if (code<0 || code>=SDL_NUM_SCANCODES) continue;
#ifdef __APPLE__
                // Defer Command so local paste never sends a standalone Windows
                // key-up (which would open Start before the Unicode text arrives).
                if(command_key_event(&command_keys,code,event.type==SDL_KEYDOWN,key)) continue;
#endif
                if (event.type==SDL_KEYDOWN && code==SDL_SCANCODE_V && (event.key.keysym.mod & (KMOD_CTRL|KMOD_GUI)) && !(event.key.keysym.mod & KMOD_ALT)) {
                    emit("{\"type\":\"release\"}"); memset(keys,0,sizeof(keys)); command_keys_reset(&command_keys); paste_text(); continue;
                }
#ifdef __APPLE__
                if(event.type==SDL_KEYDOWN && (event.key.keysym.mod & KMOD_GUI)) command_chord(&command_keys,key);
#endif
                if (event.type==SDL_KEYUP) { if(keys[code]) { key(code,0); keys[code]=0; } }
                else if (!printable(code) || (event.key.keysym.mod & (KMOD_CTRL|KMOD_ALT|KMOD_GUI))) { key(code,1); keys[code]=1; }
            } else if (event.type==SDL_TEXTINPUT && !(SDL_GetModState() & (KMOD_CTRL|KMOD_ALT|KMOD_GUI))) text(event.text.text);
        } while (SDL_PollEvent(&event));
        if (moved && !s.no_control) pointer(window,&s,mx,my,dragging);
        SDL_LockMutex(s.mutex); AVFrame *next=s.pending; s.pending=NULL; CursorImage *next_cursor=s.cursor_pending;s.cursor_pending=NULL; SDL_UnlockMutex(s.mutex);
        if(next_cursor)cursor_view_set(&cursor_view,next_cursor);
        if (next) {
            if (!texture || tw!=next->width || th!=next->height) {
                SDL_DestroyTexture(texture); tw=next->width; th=next->height; s.width=tw; s.height=th;
                texture=SDL_CreateTexture(renderer,SDL_PIXELFORMAT_IYUV,SDL_TEXTUREACCESS_STREAMING,tw,th);
            }
            if (!texture || SDL_UpdateYUVTexture(texture,NULL,next->data[0],next->linesize[0],next->data[1],next->linesize[1],next->data[2],next->linesize[2])<0) { fprintf(stderr,"SDL texture: %s\n",SDL_GetError()); SDL_AtomicSet(&s.failed,1); running=0; }
            av_frame_free(&next);
            if (!ready && texture) { printf("{\"event\":\"ready\",\"width\":%d,\"height\":%d,\"driver\":\"%s\"}\n",tw,th,SDL_GetCurrentVideoDriver()); fflush(stdout); ready=1; }
            if(texture) {
                int rw,rh; SDL_GetRendererOutputSize(renderer,&rw,&rh); SDL_Rect dest=fitted(rw,rh,tw,th);
                SDL_RenderClear(renderer); SDL_RenderCopy(renderer,texture,NULL,&dest); SDL_RenderPresent(renderer); rendered++;
            }
        }
        int cw,ch;SDL_GetWindowSize(window,&cw,&ch);
        if(!cursor_view_update(&cursor_view,window,fitted(cw,ch,s.width,s.height),s.no_control)){fprintf(stderr,"SDL cursor: %s\n",SDL_GetError());SDL_AtomicSet(&s.failed,1);running=0;}
        Uint64 now=SDL_GetTicks64();
        if (now-last_stats>=1000) { printf("{\"event\":\"stats\",\"decodedFrames\":%d,\"renderedFrames\":%u,\"elapsedMs\":%llu}\n",SDL_AtomicGet(&s.frames),rendered,(unsigned long long)now); fflush(stdout); last_stats=now; }
        if (SDL_AtomicGet(&s.done) && !next) running=0;
    }
    emit("{\"type\":\"release\"}"); emit("{\"type\":\"stop\"}");
    SDL_AtomicSet(&s.quit,1); SDL_StopTextInput(); cursor_view_clear(&cursor_view); SDL_DestroyTexture(texture); SDL_DestroyRenderer(renderer); SDL_DestroyWindow(window);
    SDL_WaitThread(worker,NULL);
    av_frame_free(&s.pending); cursor_image_free(s.cursor_pending); SDL_DestroyMutex(s.mutex);
    int result=SDL_AtomicGet(&s.failed); SDL_Quit(); return result ? 1 : 0;
}
