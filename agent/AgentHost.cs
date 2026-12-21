using System;
using System.IO;
using System.Web.Script.Serialization;
namespace WdbScrcpy {
    public class AgentConfig {
        public int port, monitor, bitrate, maxSize;
        public double fps;
        public bool noControl, elevatedControl;
        public string token;
    }
    public static class AgentHost {
        [STAThread]
        public static int Main(string[] args) {
            if(args.Length==3 && args[0]=="--elevated-input") {
                int parentPid;if(!Int32.TryParse(args[1],out parentPid)||parentPid<=0)return 1;
                try{DesktopAgent.SetProcessDPIAware();return ElevatedInputHost.Run(parentPid,args[2]);}
                catch(Exception error){Console.Error.WriteLine(error.Message);return 1;}
            }
            if (args.Length != 1) { Console.Error.WriteLine("Expected session configuration path"); return 1; }
            string configPath = Path.GetFullPath(args[0]);
            try {
                if (!Environment.UserInteractive) throw new InvalidOperationException("DESKTOP_UNAVAILABLE: interactive logged-in user required");
                var config = new JavaScriptSerializer().Deserialize<AgentConfig>(File.ReadAllText(configPath));
                string encoder = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "wdb-scrcpy-encoder.exe");
                DesktopAgent.Run(config.port, config.token, encoder, config.monitor, config.fps, config.bitrate, config.maxSize, config.noControl, config.elevatedControl, configPath + ".ready");
                return 0;
            } catch (Exception error) {
                Console.Error.WriteLine(error.Message);
                try { File.WriteAllText(configPath + ".error", error.Message); } catch { }
                return 1;
            } finally {
                try { File.Delete(configPath + ".ready"); } catch { }
            }
        }
    }
}
