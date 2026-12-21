using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using Windows.UI.Input.Preview.Injection;

namespace WdbScrcpy {
    // This command is the entire capability exposed to the local input helper.
    // Pointer coordinates are already mapped to the absolute virtual desktop.
    public sealed class InputCommand {
        public string type,code,text;
        public int x,y,button,delta;
        public bool down;
    }
    interface IInputBackend : IDisposable {
        string Execute(InputCommand command);
    }
    sealed class WinRtInput : IInputBackend {
        readonly InputInjector injector;
        readonly HashSet<ushort> keys=new HashSet<ushort>();
        readonly HashSet<int> buttons=new HashSet<int>();
        static readonly InjectedInputMouseOptions[] Downs = { InjectedInputMouseOptions.LeftDown, InjectedInputMouseOptions.MiddleDown, InjectedInputMouseOptions.RightDown, InjectedInputMouseOptions.XDown, InjectedInputMouseOptions.XDown };
        static readonly InjectedInputMouseOptions[] Ups = { InjectedInputMouseOptions.LeftUp, InjectedInputMouseOptions.MiddleUp, InjectedInputMouseOptions.RightUp, InjectedInputMouseOptions.XUp, InjectedInputMouseOptions.XUp };
        [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint mapType);
        public WinRtInput() {
            DesktopAgent.EnsureDesktop();
            try { injector=InputInjector.TryCreate(); }
            catch (Exception error) { throw new InvalidOperationException("INPUT_UNAVAILABLE: Windows WinRT InputInjector could not be opened. " + error.Message, error); }
            if (injector==null) throw new InvalidOperationException("INPUT_UNAVAILABLE: Windows WinRT InputInjector is unavailable on this desktop. Use --no-control to view the screen.");
        }
        void Mouse(InjectedInputMouseOptions options,int x=0,int y=0,uint data=0) {
            try { injector.InjectMouseInput(new[] { new InjectedInputMouseInfo { MouseOptions=options,DeltaX=x,DeltaY=y,MouseData=data } }); }
            catch(Exception error) { throw new InvalidOperationException("INPUT_REJECTED: Windows WinRT mouse input failed. " + error.Message,error); }
        }
        void Keyboard(params InjectedInputKeyboardInfo[] events) {
            try { injector.InjectKeyboardInput(events); }
            catch(Exception error) { throw new InvalidOperationException("INPUT_REJECTED: Windows WinRT keyboard input failed. " + error.Message,error); }
        }
        static bool Extended(ushort vk) { return (vk>=0x21 && vk<=0x2e) || vk==0xa3 || vk==0xa5 || vk==0x5b || vk==0x5c; }
        void Key(ushort vk,bool down) {
            var options=down ? InjectedInputKeyOptions.None : InjectedInputKeyOptions.KeyUp;
            if(Extended(vk)) options|=InjectedInputKeyOptions.ExtendedKey;
            Keyboard(new InjectedInputKeyboardInfo { VirtualKey=vk,ScanCode=(ushort)(MapVirtualKey(vk,4)&0xff),KeyOptions=options });
        }
        void Button(int button,bool down) { Mouse(down ? Downs[button] : Ups[button],data:button<3 ? 0u : (uint)(button-2)); }
        static ushort VirtualKey(string code) {
            if(code==null)throw new InvalidDataException("Unsupported key");
            if(code.Length==4 && code.StartsWith("Key") && code[3]>='A' && code[3]<='Z')return code[3];
            if(code.Length==6 && code.StartsWith("Digit") && code[5]>='0' && code[5]<='9')return code[5];
            int n;if(code.StartsWith("F") && Int32.TryParse(code.Substring(1),out n) && n>=1 && n<=24)return (ushort)(111+n);
            var map=new Dictionary<string,ushort> {
                {"Enter",13},{"Escape",27},{"Tab",9},{"Space",32},{"Backspace",8},{"Delete",46},{"Insert",45},
                {"Home",36},{"End",35},{"PageUp",33},{"PageDown",34},{"ArrowLeft",37},{"ArrowUp",38},{"ArrowRight",39},{"ArrowDown",40},
                {"ShiftLeft",160},{"ShiftRight",161},{"ControlLeft",162},{"ControlRight",163},{"AltLeft",164},{"AltRight",165},
                {"MetaLeft",91},{"MetaRight",92},{"CapsLock",20},{"Minus",189},{"Equal",187},{"BracketLeft",219},{"BracketRight",221},
                {"Backslash",220},{"Semicolon",186},{"Quote",222},{"Backquote",192},{"Comma",188},{"Period",190},{"Slash",191}
            };
            ushort key;if(!map.TryGetValue(code,out key))throw new InvalidDataException("Unsupported key");return key;
        }
        public string Execute(InputCommand command) {
            if(command==null)throw new InvalidDataException("Missing input command");
            if(command.type=="release")return Release();
            DesktopAgent.EnsureDesktop();
            switch(command.type) {
                case "ping": return null;
                case "pointer":
                    if(command.x<0||command.x>65535||command.y<0||command.y>65535)throw new InvalidDataException("Invalid absolute pointer");
                    Mouse(InjectedInputMouseOptions.Move|InjectedInputMouseOptions.Absolute|InjectedInputMouseOptions.VirtualDesk,command.x,command.y);break;
                case "button":
                    if(command.button<0||command.button>4)throw new InvalidDataException("Invalid button");
                    if(command.down)buttons.Add(command.button);Button(command.button,command.down);if(!command.down)buttons.Remove(command.button);break;
                case "key":
                    ushort vk=VirtualKey(command.code);if(command.down)keys.Add(vk);Key(vk,command.down);if(!command.down)keys.Remove(vk);break;
                case "wheel":
                    if(Math.Abs((long)command.delta)>1200)throw new InvalidDataException("Invalid wheel");
                    Mouse(InjectedInputMouseOptions.Wheel,data:unchecked((uint)command.delta));break;
                case "text":
                    if(command.text==null||command.text.Length>16384||command.text.IndexOf('\0')>=0)throw new InvalidDataException("Invalid text");
                    foreach(char ch in command.text)Keyboard(new InjectedInputKeyboardInfo { ScanCode=ch,KeyOptions=InjectedInputKeyOptions.Unicode },new InjectedInputKeyboardInfo { ScanCode=ch,KeyOptions=InjectedInputKeyOptions.Unicode|InjectedInputKeyOptions.KeyUp });
                    break;
                default: throw new InvalidDataException("Unsupported input command");
            }
            return null;
        }
        string Release() {
            if(keys.Count==0&&buttons.Count==0)return null;
            int keysReleased=0,buttonsReleased=0;
            try {
                DesktopAgent.EnsureDesktop();
                foreach(ushort key in keys)try{Key(key,false);keysReleased++;}catch(Exception error){Console.Error.WriteLine(error.Message);}
                foreach(int button in buttons)try{Button(button,false);buttonsReleased++;}catch(Exception error){Console.Error.WriteLine(error.Message);}
            } catch(Exception error){Console.Error.WriteLine(error.Message);}
            string summary="WDB_SCRCPY_INPUT_RELEASED keys="+keysReleased+"/"+keys.Count+" buttons="+buttonsReleased+"/"+buttons.Count;
            keys.Clear();buttons.Clear();return summary;
        }
        public void Dispose() { var released=Release();if(released!=null)try{Console.WriteLine(released);}catch{} }
    }
}
