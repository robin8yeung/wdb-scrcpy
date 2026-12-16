#ifndef WDB_COMMAND_KEYS_H
#define WDB_COMMAND_KEYS_H
#include <SDL.h>
#include <string.h>
typedef struct { unsigned char pending[2],control[2]; } CommandKeys;
typedef void (*CommandKeyEmitter)(SDL_Scancode code,int down);
static inline void command_keys_reset(CommandKeys *state) { memset(state,0,sizeof(*state)); }
static inline int command_key_event(CommandKeys *state,SDL_Scancode code,int down,CommandKeyEmitter send) {
    if(code!=SDL_SCANCODE_LGUI && code!=SDL_SCANCODE_RGUI) return 0;
    int side=code==SDL_SCANCODE_RGUI;
    if(down) state->pending[side]=1;
    else {
        if(state->control[side]) send(side?SDL_SCANCODE_RCTRL:SDL_SCANCODE_LCTRL,0);
        else if(state->pending[side]) { send(code,1); send(code,0); }
        state->pending[side]=0; state->control[side]=0;
    }
    return 1;
}
static inline void command_chord(CommandKeys *state,CommandKeyEmitter send) {
    for(int side=0;side<2;side++) if(state->pending[side]) {
        send(side?SDL_SCANCODE_RCTRL:SDL_SCANCODE_LCTRL,1); state->control[side]=1; state->pending[side]=0;
    }
}
#endif
