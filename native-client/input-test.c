#define SDL_MAIN_HANDLED
#include "command_keys.h"
#include <stdio.h>
static int count,failed;
static SDL_Scancode codes[8]; static int downs[8];
static void send(SDL_Scancode code,int down) { if(count<8) { codes[count]=code; downs[count]=down; } count++; }
#define CHECK(condition) do { if(!(condition)) { fprintf(stderr,"Failed input regression at line %d\n",__LINE__); failed=1; } } while(0)
int main(void) {
    CommandKeys state; command_keys_reset(&state);
    CHECK(command_key_event(&state,SDL_SCANCODE_LGUI,1,send)); CHECK(count==0);
    // The actual paste path releases remote modifiers and resets the deferred key.
    command_keys_reset(&state); command_key_event(&state,SDL_SCANCODE_LGUI,0,send); CHECK(count==0);
    command_key_event(&state,SDL_SCANCODE_LGUI,1,send); command_chord(&state,send); command_key_event(&state,SDL_SCANCODE_LGUI,0,send);
    CHECK(count==2 && codes[0]==SDL_SCANCODE_LCTRL && downs[0]==1 && codes[1]==SDL_SCANCODE_LCTRL && downs[1]==0);
    count=0; command_key_event(&state,SDL_SCANCODE_RGUI,1,send); command_key_event(&state,SDL_SCANCODE_RGUI,0,send);
    CHECK(count==2 && codes[0]==SDL_SCANCODE_RGUI && downs[0]==1 && downs[1]==0);
    count=0; command_key_event(&state,SDL_SCANCODE_LGUI,1,send); command_keys_reset(&state); command_key_event(&state,SDL_SCANCODE_LGUI,0,send); CHECK(count==0);
    CHECK(command_key_event(&state,SDL_SCANCODE_A,1,send)==0);
    if(!failed) puts("Native Command/paste/focus input regressions passed."); return failed;
}
