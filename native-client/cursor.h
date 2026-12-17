#ifndef WDB_CURSOR_H
#define WDB_CURSOR_H
#include <SDL.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <math.h>
#ifdef _WIN32
#include <SDL_syswm.h>
#endif
typedef struct { int visible,width,height,x,y; unsigned char *pixels; } CursorImage;
static void cursor_image_free(CursorImage *image) { if(image){free(image->pixels);free(image);} }
static unsigned cursor_u16(const unsigned char *p) { return ((unsigned)p[0]<<8)|p[1]; }
static CursorImage *cursor_packet(const unsigned char *bytes,size_t length) {
    if(length<9 || bytes[0]>1)return NULL;
    unsigned w=cursor_u16(bytes+1),h=cursor_u16(bytes+3),x=cursor_u16(bytes+5),y=cursor_u16(bytes+7);
    if(!bytes[0]) { if(length!=9 || w || h || x || y)return NULL; }
    else if(!w || !h || w>256 || h>256 || x>=w || y>=h || length!=9+(size_t)w*h*4)return NULL;
    CursorImage *image=calloc(1,sizeof(*image));if(!image)return NULL;
    image->visible=bytes[0];image->width=(int)w;image->height=(int)h;image->x=(int)x;image->y=(int)y;
    if(image->visible){image->pixels=malloc(length-9);if(!image->pixels){free(image);return NULL;}memcpy(image->pixels,bytes+9,length-9);}
    return image;
}
typedef struct { CursorImage *image; SDL_Cursor *cursor; int width,height,x,y,applied; } CursorView;
static int cursor_scope(int image,int no_control,int focused,int mouse_focus,SDL_Rect area,int x,int y) {
    return image && !no_control && focused && mouse_focus && x>=area.x && x<area.x+area.w && y>=area.y && y<area.y+area.h;
}
static void cursor_view_set(CursorView *view,CursorImage *image) {
    int active=view->applied>0;
    if(active){SDL_SetCursor(SDL_GetDefaultCursor());SDL_ShowCursor(SDL_ENABLE);}
    if(view->cursor)SDL_FreeCursor(view->cursor);cursor_image_free(view->image);
    view->image=image;view->cursor=NULL;view->width=view->height=0;view->applied=active?-1:0;
}
static int cursor_view_update(CursorView *view,SDL_Window *window,SDL_Rect area,int no_control) {
    int x,y;SDL_GetMouseState(&x,&y);
    int active=cursor_scope(view->image!=NULL,no_control,(SDL_GetWindowFlags(window)&SDL_WINDOW_INPUT_FOCUS)!=0,SDL_GetMouseFocus()==window,area,x,y);
    int desired=active?(view->image->visible?1:2):0;
    if(desired==1) {
        double dpi_scale=1.0;
#ifdef _WIN32
        SDL_SysWMinfo wm;SDL_VERSION(&wm.version);
        typedef UINT (WINAPI *WindowDpi)(HWND);
        WindowDpi window_dpi=(WindowDpi)GetProcAddress(GetModuleHandleW(L"user32.dll"),"GetDpiForWindow");
        if(window_dpi && SDL_GetWindowWMInfo(window,&wm) && wm.subsystem==SDL_SYSWM_WINDOWS) { UINT dpi=window_dpi(wm.info.win.window);if(dpi>=96 && dpi<=960)dpi_scale=dpi/96.0; }
#endif
        int width=(int)lround(view->image->width*dpi_scale),height=(int)lround(view->image->height*dpi_scale);
        width=width<1?1:width>256?256:width;height=height<1?1:height>256?256:height;
        if(!view->cursor || width!=view->width || height!=view->height) {
            SDL_Surface *source=SDL_CreateRGBSurfaceWithFormatFrom(view->image->pixels,view->image->width,view->image->height,32,view->image->width*4,SDL_PIXELFORMAT_RGBA32);
            SDL_Surface *scaled=SDL_CreateRGBSurfaceWithFormat(0,width,height,32,SDL_PIXELFORMAT_RGBA32);
            if(!source || !scaled){SDL_FreeSurface(source);SDL_FreeSurface(scaled);return 0;}
            SDL_SetSurfaceBlendMode(source,SDL_BLENDMODE_NONE);
            int hotspot_x=(int)lround((double)view->image->x*width/view->image->width),hotspot_y=(int)lround((double)view->image->y*height/view->image->height);
            if(hotspot_x>=width)hotspot_x=width-1;if(hotspot_y>=height)hotspot_y=height-1;
            int result=SDL_BlitScaled(source,NULL,scaled,NULL);
            SDL_Cursor *cursor=result==0?SDL_CreateColorCursor(scaled,hotspot_x,hotspot_y):NULL;
            SDL_FreeSurface(source);SDL_FreeSurface(scaled);if(!cursor)return 0;
            SDL_SetCursor(SDL_GetDefaultCursor());if(view->cursor)SDL_FreeCursor(view->cursor);view->cursor=cursor;view->width=width;view->height=height;view->x=hotspot_x;view->y=hotspot_y;view->applied=-1;
        }
    }
    if(desired!=view->applied) {
        // Do not let background remote shape changes overwrite another app's
        // native cursor. Restore only when leaving our active cursor scope.
        if(desired || view->applied>0){SDL_SetCursor(desired==1?view->cursor:SDL_GetDefaultCursor());SDL_ShowCursor(desired==2?SDL_DISABLE:SDL_ENABLE);}view->applied=desired;
        printf("{\"event\":\"cursor\",\"active\":%s,\"visible\":%s,\"focused\":%s,\"mouseFocus\":%s,\"width\":%d,\"height\":%d,\"hotspotX\":%d,\"hotspotY\":%d}\n",active?"true":"false",desired==2?"false":"true",(SDL_GetWindowFlags(window)&SDL_WINDOW_INPUT_FOCUS)?"true":"false",SDL_GetMouseFocus()==window?"true":"false",desired==1?view->width:0,desired==1?view->height:0,desired==1?view->x:0,desired==1?view->y:0);fflush(stdout);
    }
    return 1;
}
static void cursor_view_clear(CursorView *view) { if(view->applied>0){SDL_SetCursor(SDL_GetDefaultCursor());SDL_ShowCursor(SDL_ENABLE);}if(view->cursor)SDL_FreeCursor(view->cursor);cursor_image_free(view->image);memset(view,0,sizeof(*view)); }
#endif
