// MIT. A synchronous GPU capture/encode path: no historical raw-frame queue.
#include <windows.h>
#include <d3d11.h>
#include <d3d10.h>
#include <dxgi1_2.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>
#include <io.h>
#include <fcntl.h>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <chrono>
#include <condition_variable>
#include <cstdio>
#include <cstdlib>
#include <memory>
#include <mutex>
#include <stdexcept>
#include <string>
#include <vector>
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/hwcontext_d3d11va.h>
#include <libavutil/opt.h>
#include <libavutil/time.h>
#include <libavfilter/avfilter.h>
#include <libavfilter/buffersrc.h>
#include <libavfilter/buffersink.h>
}
using namespace winrt;
using namespace winrt::Windows::Graphics::Capture;
using namespace winrt::Windows::Graphics::DirectX;
static void check_av(int result,const char *action) {
    if(result<0){char message[AV_ERROR_MAX_STRING_SIZE];av_strerror(result,message,sizeof(message));throw std::runtime_error(std::string(action)+": "+message);}
}
struct Buffer { AVBufferRef *p=nullptr; ~Buffer(){av_buffer_unref(&p);} };
struct Frame { AVFrame *p=av_frame_alloc(); ~Frame(){av_frame_free(&p);} };
struct Settings {int monitor=0,bitrate=8000000,max_size=0;double fps=30;bool cursor=false,probe=false;std::string mode;};
struct Mode {const char *name,*encoder;bool download;int low_power,hardware;};
static const Mode modes[]={
    {"qsv-gpu-low-power","h264_qsv",false,1,-1},
    {"qsv-gpu","h264_qsv",false,0,-1},
    {"qsv-download-low-power","h264_qsv",true,1,-1},
    {"qsv-download","h264_qsv",true,0,-1},
    {"mf-hardware","h264_mf",true,-1,1},
    {"mf-software","h264_mf",true,-1,0}
};
class Capture {
    struct State {
        std::mutex mutex;std::condition_variable ready;
        Direct3D11CaptureFrame latest{nullptr};bool stopped=false;
    };
    std::shared_ptr<State> state=std::make_shared<State>();
    GraphicsCaptureItem item{nullptr};Direct3D11CaptureFramePool pool{nullptr};GraphicsCaptureSession session{nullptr};
    Direct3D11CaptureFramePool::FrameArrived_revoker arrived;
    GraphicsCaptureItem::Closed_revoker closed;
public:
    com_ptr<ID3D11Device> device;com_ptr<ID3D11DeviceContext> context;
    Buffer hardware,frames;int width=0,height=0;
    explicit Capture(const Settings &settings) {
        if(!GraphicsCaptureSession::IsSupported())throw std::runtime_error("CAPTURE_UNAVAILABLE: Windows Graphics Capture is unavailable");
        std::vector<HMONITOR> monitors;
        EnumDisplayMonitors(nullptr,nullptr,[](HMONITOR h,HDC,LPRECT,LPARAM data)->BOOL{reinterpret_cast<std::vector<HMONITOR>*>(data)->push_back(h);return TRUE;},reinterpret_cast<LPARAM>(&monitors));
        if(settings.monitor<0 || settings.monitor>=static_cast<int>(monitors.size()))throw std::runtime_error("MONITOR_UNAVAILABLE");
        auto monitor=monitors[settings.monitor];com_ptr<IDXGIFactory1> factory;check_hresult(CreateDXGIFactory1(__uuidof(IDXGIFactory1),factory.put_void()));
        com_ptr<IDXGIAdapter1> chosen;
        for(UINT a=0;!chosen;a++){com_ptr<IDXGIAdapter1> adapter;if(factory->EnumAdapters1(a,adapter.put())==DXGI_ERROR_NOT_FOUND)break;
            for(UINT o=0;;o++){com_ptr<IDXGIOutput> output;if(adapter->EnumOutputs(o,output.put())==DXGI_ERROR_NOT_FOUND)break;DXGI_OUTPUT_DESC desc{};check_hresult(output->GetDesc(&desc));if(desc.Monitor==monitor){chosen=adapter;break;}}}
        if(!chosen)throw std::runtime_error("Cannot identify the monitor's GPU");
        D3D_FEATURE_LEVEL level;check_hresult(D3D11CreateDevice(chosen.get(),D3D_DRIVER_TYPE_UNKNOWN,nullptr,D3D11_CREATE_DEVICE_BGRA_SUPPORT|D3D11_CREATE_DEVICE_VIDEO_SUPPORT,nullptr,0,D3D11_SDK_VERSION,device.put(),&level,context.put()));
        if(auto multi=device.try_as<ID3D10Multithread>())multi->SetMultithreadProtected(TRUE);
        auto dxgi=device.as<IDXGIDevice>();com_ptr<IInspectable> inspectable;
        check_hresult(CreateDirect3D11DeviceFromDXGIDevice(dxgi.get(),inspectable.put()));
        auto rt_device=inspectable.as<winrt::Windows::Graphics::DirectX::Direct3D11::IDirect3DDevice>();
        auto interop=get_activation_factory<GraphicsCaptureItem,IGraphicsCaptureItemInterop>();
        check_hresult(interop->CreateForMonitor(monitor,guid_of<GraphicsCaptureItem>(),put_abi(item)));
        auto size=item.Size();width=size.Width;height=size.Height;
        pool=Direct3D11CaptureFramePool::CreateFreeThreaded(rt_device,DirectXPixelFormat::B8G8R8A8UIntNormalized,2,size);
        session=pool.CreateCaptureSession(item);
        // This is a property of this capture session, not the system cursor.
        session.IsCursorCaptureEnabled(settings.cursor);
        auto shared=state;
        arrived=pool.FrameArrived(auto_revoke,[shared](const auto &sender,const auto &){
            Direct3D11CaptureFrame newest{nullptr};
            while(auto frame=sender.TryGetNextFrame()){if(newest)newest.Close();newest=frame;}
            if(!newest)return;
            Direct3D11CaptureFrame previous{nullptr};
            {std::lock_guard<std::mutex> lock(shared->mutex);if(shared->stopped){newest.Close();return;}previous=std::move(shared->latest);shared->latest=std::move(newest);}
            if(previous)previous.Close();shared->ready.notify_one();
        });
        closed=item.Closed(auto_revoke,[shared](const auto&,const auto&){std::lock_guard<std::mutex> lock(shared->mutex);shared->stopped=true;shared->ready.notify_all();});
        hardware.p=av_hwdevice_ctx_alloc(AV_HWDEVICE_TYPE_D3D11VA);if(!hardware.p)throw std::bad_alloc();
        auto av_device=reinterpret_cast<AVHWDeviceContext*>(hardware.p->data);
        auto d3d=reinterpret_cast<AVD3D11VADeviceContext*>(av_device->hwctx);d3d->device=device.get();d3d->device->AddRef();
        check_av(av_hwdevice_ctx_init(hardware.p),"Initialize capture GPU");
        frames.p=av_hwframe_ctx_alloc(hardware.p);if(!frames.p)throw std::bad_alloc();
        auto pool_context=reinterpret_cast<AVHWFramesContext*>(frames.p->data);
        pool_context->format=AV_PIX_FMT_D3D11;pool_context->sw_format=AV_PIX_FMT_BGRA;pool_context->width=width;pool_context->height=height;
        reinterpret_cast<AVD3D11VAFramesContext*>(pool_context->hwctx)->BindFlags=D3D11_BIND_SHADER_RESOURCE|D3D11_BIND_RENDER_TARGET;
        check_av(av_hwframe_ctx_init(frames.p),"Initialize capture surfaces");
        session.StartCapture();
    }
    ~Capture(){
        {std::lock_guard<std::mutex> lock(state->mutex);state->stopped=true;state->ready.notify_all();}
        arrived.revoke();closed.revoke();if(session)session.Close();if(pool)pool.Close();
        if(state->latest)state->latest.Close();
    }
    bool newest(AVFrame *destination,bool wait) {
        Direct3D11CaptureFrame frame{nullptr};
        {std::unique_lock<std::mutex> lock(state->mutex);if(wait)state->ready.wait_for(lock,std::chrono::seconds(5),[this]{return state->stopped||state->latest;});
            if(state->stopped)throw std::runtime_error("DISPLAY_CHANGED: capture item closed");
            frame=std::move(state->latest);state->latest=nullptr;}
        if(!frame){if(wait)throw std::runtime_error("CAPTURE_UNAVAILABLE: no desktop frames");return false;}
        auto size=frame.ContentSize();if(size.Width!=width||size.Height!=height){frame.Close();throw std::runtime_error("DISPLAY_CHANGED: restart with current monitor layout");}
        auto access=frame.Surface().as<::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess>();com_ptr<ID3D11Texture2D> texture;
        check_hresult(access->GetInterface(__uuidof(ID3D11Texture2D),texture.put_void()));
        av_frame_unref(destination);check_av(av_hwframe_get_buffer(frames.p,destination,0),"Allocate capture frame");
        D3D11_BOX box{0,0,0,static_cast<UINT>(width),static_cast<UINT>(height),1};
        context->CopySubresourceRegion(reinterpret_cast<ID3D11Texture2D*>(destination->data[0]),static_cast<UINT>(reinterpret_cast<uintptr_t>(destination->data[1])),0,0,0,texture.get(),0,&box);
        frame.Close();return true;
    }
};
class Pipeline {
    AVFilterGraph *graph=nullptr;AVFilterContext *source=nullptr,*sink=nullptr;
    AVCodecContext *codec=nullptr;AVFormatContext *mux=nullptr;AVStream *stream=nullptr;
    AVPacket *packet=av_packet_alloc();Frame filtered;
public:
    int width,height;const Mode &mode;
    Pipeline(Capture &capture,const Settings &settings,const Mode &selected):mode(selected) {
        double factor=settings.max_size?std::min(1.0,static_cast<double>(settings.max_size)/std::max(capture.width,capture.height)):1.0;
        width=std::max(2,static_cast<int>(capture.width*factor)/2*2);height=std::max(2,static_cast<int>(capture.height*factor)/2*2);
        try {
            graph=avfilter_graph_alloc();if(!graph||!packet||!filtered.p)throw std::bad_alloc();
            source=avfilter_graph_alloc_filter(graph,avfilter_get_by_name("buffer"),"desktop");if(!source)throw std::runtime_error("Missing GPU buffer source");
            auto parameters=av_buffersrc_parameters_alloc();if(!parameters)throw std::bad_alloc();
            parameters->format=AV_PIX_FMT_D3D11;parameters->time_base=AVRational{1,1000000};parameters->width=capture.width;parameters->height=capture.height;parameters->sample_aspect_ratio=AVRational{1,1};parameters->hw_frames_ctx=av_buffer_ref(capture.frames.p);
            int result=av_buffersrc_parameters_set(source,parameters);av_buffer_unref(&parameters->hw_frames_ctx);av_free(parameters);check_av(result,"Configure GPU source");
            check_av(avfilter_init_str(source,nullptr),"Initialize GPU source");
            check_av(avfilter_graph_create_filter(&sink,avfilter_get_by_name("buffersink"),"encoded_input",nullptr,nullptr,graph),"Create frame sink");
            std::string filter="scale_d3d11=width="+std::to_string(width)+":height="+std::to_string(height)+":format=nv12";
            if(mode.download)filter+=",hwdownload,format=nv12";else filter+=",hwmap=derive_device=qsv,format=qsv";
            AVFilterInOut *inputs=avfilter_inout_alloc(),*outputs=avfilter_inout_alloc();if(!inputs||!outputs)throw std::bad_alloc();
            inputs->name=av_strdup("out");inputs->filter_ctx=sink;inputs->pad_idx=0;
            outputs->name=av_strdup("in");outputs->filter_ctx=source;outputs->pad_idx=0;
            result=avfilter_graph_parse_ptr(graph,filter.c_str(),&inputs,&outputs,nullptr);avfilter_inout_free(&inputs);avfilter_inout_free(&outputs);check_av(result,"Build GPU scaling graph");
            check_av(avfilter_graph_config(graph,nullptr),"Configure GPU scaling graph");
            const AVCodec *implementation=avcodec_find_encoder_by_name(mode.encoder);if(!implementation)throw std::runtime_error("Encoder is not compiled in");
            codec=avcodec_alloc_context3(implementation);if(!codec)throw std::bad_alloc();
            codec->width=width;codec->height=height;codec->pix_fmt=static_cast<AVPixelFormat>(av_buffersink_get_format(sink));codec->time_base=AVRational{1,1000000};codec->framerate=av_d2q(settings.fps,1000000);codec->bit_rate=settings.bitrate;codec->gop_size=std::max(1,static_cast<int>(settings.fps));codec->max_b_frames=0;codec->flags|=AV_CODEC_FLAG_GLOBAL_HEADER|AV_CODEC_FLAG_LOW_DELAY;
            if(auto pool=av_buffersink_get_hw_frames_ctx(sink))codec->hw_frames_ctx=av_buffer_ref(pool);
            AVDictionary *options=nullptr;
            if(mode.low_power>=0){av_dict_set(&options,"preset","veryfast",0);av_dict_set(&options,"look_ahead","0",0);av_dict_set(&options,"async_depth","1",0);av_dict_set(&options,"low_power",mode.low_power?"1":"0",0);}
            if(mode.hardware>=0){av_dict_set(&options,"hw_encoding",mode.hardware?"1":"0",0);av_dict_set(&options,"rate_control","cbr",0);av_dict_set(&options,"scenario","display_remoting",0);}
            result=avcodec_open2(codec,implementation,&options);av_dict_free(&options);check_av(result,"Open desktop encoder");
        }catch(...){clear();throw;}
    }
    void clear(){if(mux){if(mux->pb)avio_closep(&mux->pb);avformat_free_context(mux);mux=nullptr;}avcodec_free_context(&codec);avfilter_graph_free(&graph);av_packet_free(&packet);}
    ~Pipeline(){clear();}
    void output(){check_av(avformat_alloc_output_context2(&mux,nullptr,"nut","pipe:1"),"Create NUT output");stream=avformat_new_stream(mux,nullptr);if(!stream)throw std::bad_alloc();stream->time_base=codec->time_base;check_av(avcodec_parameters_from_context(stream->codecpar,codec),"Describe H.264");mux->flags|=AVFMT_FLAG_FLUSH_PACKETS;mux->flush_packets=1;check_av(avio_open(&mux->pb,"pipe:1",AVIO_FLAG_WRITE),"Open media pipe");check_av(avformat_write_header(mux,nullptr),"Write NUT header");avio_flush(mux->pb);}
    int encode(AVFrame *input){check_av(av_buffersrc_add_frame_flags(source,input,AV_BUFFERSRC_FLAG_KEEP_REF),"Submit newest desktop frame");int count=0;
        for(;;){int result=av_buffersink_get_frame(sink,filtered.p);if(result==AVERROR(EAGAIN))break;check_av(result,"Scale desktop frame");check_av(avcodec_send_frame(codec,filtered.p),"Encode desktop frame");av_frame_unref(filtered.p);
            for(;;){result=avcodec_receive_packet(codec,packet);if(result==AVERROR(EAGAIN))break;check_av(result,"Receive desktop packet");count++;if(mux){av_packet_rescale_ts(packet,codec->time_base,stream->time_base);packet->stream_index=stream->index;check_av(av_write_frame(mux,packet),"Write desktop packet");avio_flush(mux->pb);}av_packet_unref(packet);}}
        return count;
    }
};
static void metadata(const Pipeline &pipeline){std::printf("{\"capture\":\"windows-graphics-capture\",\"scaling\":\"direct3d11\",\"encoder\":\"%s\",\"mode\":\"%s\",\"width\":%d,\"height\":%d,\"lowPower\":%s}\n",pipeline.mode.encoder,pipeline.mode.name,pipeline.width,pipeline.height,pipeline.mode.low_power==1?"true":"false");}
int main(int argc,char **argv){try{
    Settings settings;for(int i=1;i<argc;i++){std::string key=argv[i];if(key=="--probe")settings.probe=true;else if(i+1<argc){std::string value=argv[++i];if(key=="--monitor")settings.monitor=std::stoi(value);else if(key=="--fps")settings.fps=std::stod(value);else if(key=="--bitrate")settings.bitrate=std::stoi(value);else if(key=="--max-size")settings.max_size=std::stoi(value);else if(key=="--cursor")settings.cursor=value=="1";else if(key=="--mode")settings.mode=value;else throw std::runtime_error("Invalid encoder option");}else throw std::runtime_error("Missing encoder option value");}
    if(settings.monitor<0||!std::isfinite(settings.fps)||settings.fps<1||settings.fps>240||settings.bitrate<1||settings.max_size<0||settings.max_size>65535)throw std::runtime_error("Invalid capture settings");
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);init_apartment(apartment_type::multi_threaded);_setmode(_fileno(stdout),_O_BINARY);
    Capture capture(settings);Frame input;if(!input.p)throw std::bad_alloc();capture.newest(input.p,true);
    std::unique_ptr<Pipeline> pipeline;std::string errors;
    for(const auto &mode:modes){if(!settings.mode.empty()&&settings.mode!=mode.name)continue;try{auto candidate=std::make_unique<Pipeline>(capture,settings,mode);int packets=0;for(int n=0;n<4;n++){capture.newest(input.p,false);input.p->pts=av_gettime_relative();packets+=candidate->encode(input.p);av_usleep(static_cast<unsigned>(1000000/settings.fps));}if(!packets)throw std::runtime_error("Encoder produced no packets");pipeline=std::move(candidate);break;}catch(const std::exception &e){errors+=std::string(mode.name)+": "+e.what()+"; ";}}
    if(!pipeline)throw std::runtime_error("ENCODER_UNAVAILABLE: "+errors);
    if(settings.probe){metadata(*pipeline);return 0;}
    // The probe's GOP is discarded. Reopen to start this stream at its own IDR.
    const Mode selected=pipeline->mode;pipeline.reset();pipeline=std::make_unique<Pipeline>(capture,settings,selected);pipeline->output();
    int64_t start=av_gettime_relative(),next=start,last_stats=start;int64_t encoded=0;double period=1000000.0/settings.fps;
    for(;;){auto now=av_gettime_relative();if(now<next)av_usleep(static_cast<unsigned>(next-now));now=av_gettime_relative();next=now+static_cast<int64_t>(period);
        capture.newest(input.p,false);input.p->pts=now-start;encoded+=pipeline->encode(input.p);
        if(now-last_stats>=1000000){std::fprintf(stderr,"frame=%lld\n",static_cast<long long>(encoded));std::fflush(stderr);last_stats=now;}}
}catch(const hresult_error &e){std::fprintf(stderr,"CAPTURE_UNAVAILABLE: 0x%08x %ls\n",static_cast<unsigned>(e.code().value),e.message().c_str());return 1;}catch(const std::exception &e){std::fprintf(stderr,"%s\n",e.what());return 1;}}
