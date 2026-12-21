using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32.SafeHandles;

namespace WdbScrcpy {
    sealed class InputReply {
        public bool ok;
        public string error,summary;
    }
    // Bounded, local-only IPC between the desktop agent and its UAC-authorized child.
    static class InputPipe {
        const int MaxMessage=128*1024;
        const uint PipeAccessDuplex=3, Overlapped=0x40000000, FirstInstance=0x80000, RejectRemoteClients=8;
        static readonly Encoding Utf8=new UTF8Encoding(false,true);
        [StructLayout(LayoutKind.Sequential)] struct SECURITY_ATTRIBUTES { public int length;public IntPtr descriptor;[MarshalAs(UnmanagedType.Bool)]public bool inherit; }
        [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern SafePipeHandle CreateNamedPipe(string name,uint openMode,uint pipeMode,uint maxInstances,uint outSize,uint inSize,uint timeout,ref SECURITY_ATTRIBUTES security);
        [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetNamedPipeClientProcessId(SafePipeHandle pipe,out uint id);
        [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetNamedPipeServerProcessId(SafePipeHandle pipe,out uint id);
        public static NamedPipeServerStream CreateServer(string name) {
            var security=new PipeSecurity();security.SetAccessRuleProtection(true,false);
            using(var identity=WindowsIdentity.GetCurrent())security.AddAccessRule(new PipeAccessRule(identity.User,PipeAccessRights.FullControl,AccessControlType.Allow));
            byte[] descriptor=security.GetSecurityDescriptorBinaryForm();var pinned=GCHandle.Alloc(descriptor,GCHandleType.Pinned);
            try {
                var attributes=new SECURITY_ATTRIBUTES { length=Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES)),descriptor=pinned.AddrOfPinnedObject(),inherit=false };
                var handle=CreateNamedPipe(@"\\.\pipe\"+name,PipeAccessDuplex|Overlapped|FirstInstance,RejectRemoteClients,1,65536,65536,0,ref attributes);
                if(handle.IsInvalid){int error=Marshal.GetLastWin32Error();handle.Dispose();throw new Win32Exception(error,"Cannot create private input pipe");}
                try{return new NamedPipeServerStream(PipeDirection.InOut,true,false,handle);}catch{handle.Dispose();throw;}
            } finally { pinned.Free(); }
        }
        public static void VerifyClient(NamedPipeServerStream pipe,int expectedPid) {
            uint actual;if(!GetNamedPipeClientProcessId(pipe.SafePipeHandle,out actual)||actual!=(uint)expectedPid)throw new InvalidOperationException("INPUT_ELEVATION_FAILED: unexpected input pipe client");
        }
        public static void VerifyServer(NamedPipeClientStream pipe,int expectedPid) {
            uint actual;if(!GetNamedPipeServerProcessId(pipe.SafePipeHandle,out actual)||actual!=(uint)expectedPid)throw new InvalidOperationException("INPUT_ELEVATION_FAILED: unexpected input pipe server");
        }
        static int Remaining(Stopwatch watch,int timeout){return Math.Max(0,timeout-(int)watch.ElapsedMilliseconds);}
        static byte[] ReadExact(PipeStream stream,int length,Stopwatch watch,int timeout) {
            var buffer=new byte[length];int offset=0;
            while(offset<length){
                var op=stream.BeginRead(buffer,offset,length-offset,null,null);
                using(var completion=op.AsyncWaitHandle){
                    if(!completion.WaitOne(Remaining(watch,timeout))){stream.Dispose();throw new TimeoutException("Input pipe read timed out");}
                    int read=stream.EndRead(op);if(read==0)throw new EndOfStreamException();offset+=read;
                }
            }
            return buffer;
        }
        public static T Read<T>(PipeStream stream,int timeout) {
            var watch=Stopwatch.StartNew();int length=BitConverter.ToInt32(ReadExact(stream,4,watch,timeout),0);
            if(length<=0||length>MaxMessage)throw new InvalidDataException("Invalid input pipe message length");
            return new JavaScriptSerializer().Deserialize<T>(Utf8.GetString(ReadExact(stream,length,watch,timeout)));
        }
        public static void Write(PipeStream stream,object command,int timeout) {
            byte[] data=Utf8.GetBytes(new JavaScriptSerializer().Serialize(command));
            if(data.Length>MaxMessage)throw new InvalidDataException("Input pipe message too large");
            var packet=new byte[data.Length+4];Buffer.BlockCopy(BitConverter.GetBytes(data.Length),0,packet,0,4);Buffer.BlockCopy(data,0,packet,4,data.Length);
            var op=stream.BeginWrite(packet,0,packet.Length,null,null);
            using(var completion=op.AsyncWaitHandle){if(!completion.WaitOne(timeout)){stream.Dispose();throw new TimeoutException("Input pipe write timed out");}stream.EndWrite(op);}
        }
    }

    sealed class ElevatedInput : IInputBackend {
        NamedPipeServerStream pipe;
        Process child;
        public ElevatedInput() {
            DesktopAgent.EnsureDesktop();
            string name="wdb-scrcpy-input-"+Guid.NewGuid().ToString("N");
            using(var parent=Process.GetCurrentProcess()){
                pipe=InputPipe.CreateServer(name);
                try {
                    // ShellExecute runas asks Windows for the logged-in user's
                    // administrator token. The WDB server is never the input process.
                    child=Process.Start(new ProcessStartInfo(parent.MainModule.FileName,"--elevated-input "+parent.Id+" "+name) { UseShellExecute=true,Verb="runas",WindowStyle=ProcessWindowStyle.Hidden });
                    if(child==null)throw new InvalidOperationException("INPUT_ELEVATION_FAILED: input helper did not start");
                    var accept=pipe.BeginWaitForConnection(null,null);
                    using(var completion=accept.AsyncWaitHandle){if(!completion.WaitOne(20000))throw new TimeoutException("INPUT_ELEVATION_FAILED: input helper did not connect");pipe.EndWaitForConnection(accept);}
                    InputPipe.VerifyClient(pipe,child.Id);
                    var ready=InputPipe.Read<InputReply>(pipe,10000);CheckReply(ready);
                    DesktopAgent.EnsureDesktop();
                } catch(Win32Exception error) {
                    Dispose();if(error.NativeErrorCode==1223)throw new InvalidOperationException("INPUT_ELEVATION_DENIED: Windows administrator authorization was canceled",error);throw;
                } catch { Dispose();throw; }
            }
        }
        static void CheckReply(InputReply reply) { if(reply==null||!reply.ok)throw new InvalidOperationException(reply==null ? "INPUT_ELEVATION_FAILED: invalid helper reply" : reply.error); }
        public string Execute(InputCommand command) {
            var connection=pipe;if(connection==null)throw new EndOfStreamException("Elevated input helper is closed");
            InputPipe.Write(connection,command,10000);var reply=InputPipe.Read<InputReply>(connection,20000);CheckReply(reply);return reply.summary;
        }
        public void Dispose() {
            var connection=Interlocked.Exchange(ref pipe,null);if(connection!=null)connection.Dispose();
            var process=Interlocked.Exchange(ref child,null);if(process!=null){try{process.WaitForExit(3000);}catch{}process.Dispose();}
        }
    }

    static class ElevatedInputHost {
        [DllImport("advapi32.dll",SetLastError=true)] static extern bool OpenProcessToken(IntPtr process,uint access,out IntPtr token);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
        static void VerifyParent(Process parent) {
            using(var self=Process.GetCurrentProcess())using(var identity=WindowsIdentity.GetCurrent()){
                if(!Environment.UserInteractive||self.SessionId==0||self.SessionId!=parent.SessionId||identity.IsSystem||!new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator))
                    throw new InvalidOperationException("INPUT_ELEVATION_FAILED: an administrator in the same logged-in user session is required");
                if(!String.Equals(self.MainModule.FileName,parent.MainModule.FileName,StringComparison.OrdinalIgnoreCase))throw new InvalidOperationException("INPUT_ELEVATION_FAILED: unexpected parent executable");
                IntPtr token;if(!OpenProcessToken(parent.Handle,8,out token))throw new Win32Exception(Marshal.GetLastWin32Error(),"Cannot verify input parent identity");
                try{using(var parentUser=new WindowsIdentity(token)){if(!identity.User.Equals(parentUser.User))throw new InvalidOperationException("INPUT_ELEVATION_FAILED: administrator must be the same logged-in user");}}
                finally{CloseHandle(token);}
            }
        }
        public static int Run(int parentPid,string name) {
            Guid nonce;if(!name.StartsWith("wdb-scrcpy-input-")||!Guid.TryParseExact(name.Substring("wdb-scrcpy-input-".Length),"N",out nonce))return 1;
            using(var parent=Process.GetProcessById(parentPid)){
                VerifyParent(parent);
                // The ordinary pipe server must not impersonate this administrator
                // client. Endpoint verification uses the process IDs, not impersonation.
                using(var pipe=new NamedPipeClientStream(".",name,PipeDirection.InOut,PipeOptions.Asynchronous,TokenImpersonationLevel.Anonymous)){
                    pipe.Connect(20000);InputPipe.VerifyServer(pipe,parentPid);
                    WinRtInput input=null;
                    try {
                        input=new WinRtInput();InputPipe.Write(pipe,new InputReply { ok=true },10000);
                    } catch(Exception error){try{InputPipe.Write(pipe,new InputReply { ok=false,error=error.Message },10000);}catch{}return 1;}
                    using(input){
                        try {
                            int timeout=65000;
                            while(!parent.HasExited){
                                var command=InputPipe.Read<InputCommand>(pipe,timeout);timeout=20000;
                                string summary;
                                try { summary=input.Execute(command); }
                                catch(Exception error){try{InputPipe.Write(pipe,new InputReply { ok=false,error=error.Message },10000);}catch{}return 1;}
                                InputPipe.Write(pipe,new InputReply { ok=true,summary=summary },10000);
                            }
                        } catch(EndOfStreamException) { }
                    }
                }
            }
            return 0;
        }
    }
}
